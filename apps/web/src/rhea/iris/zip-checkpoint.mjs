import { host } from '../host.mjs';
import { localTransactions } from '../local-database.mjs';

const storage = host.storage + '-iris-zip';
const openTransaction = localTransactions(storage, 1, ['job', 'entries']);

async function transaction(write, action) {
  const tx = await openTransaction(['job', 'entries'], write ? 'readwrite' : 'readonly', write ? { durability: 'strict' } : {});
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('O navegador interrompeu o acesso ao lote guardado.'));
    let result;
    let failure;
    const jobs = tx.objectStore('job');
    const entries = tx.objectStore('entries');
    const state = jobs.get('state');
    state.onsuccess = () => {
      try {
        action(state.result, jobs, entries, value => { result = value; });
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
  });
}

export const readZipJob = () => transaction(false, (job, _jobs, _entries, result) => result(job));

export function startZipJob(job) {
  return transaction(true, (current, jobs, entries) => {
    if (current && (!current.done || current.drivePending)) throw new Error('Retome ou descarte o lote guardado antes de começar outro.');
    entries.clear();
    const { next, ...plan } = job;
    jobs.put(plan, 'plan');
    jobs.put({ id: job.id, next, total: job.indices.length, ...(job.driveOnly && { driveOnly: true, drivePending: true }),
      ...(job.fromFollowing && { fromFollowing: true }) }, 'state');
  });
}

export function discardZipJob(id) {
  return transaction(true, (job, jobs, entries) => {
    if (job?.id !== id) return;
    jobs.clear();
    entries.clear();
  });
}

export async function loadZipJob(id, includeEntries = false) {
  const { state, plan, files } = await transaction(false, (state, jobs, entries, result) => {
    if (state?.id !== id) throw new Error('O ZIP guardado mudou em outra aba.');
    const plan = jobs.get('plan');
    const files = includeEntries ? entries.getAll() : undefined;
    result({ state, plan, files });
  });
  // Both requests have completed in the same read transaction.
  const saved = plan.result;
  if (saved?.id !== id || !Array.isArray(saved.rows) || !Array.isArray(saved.indices) ||
      !saved.indices.length || (state.total != null && saved.indices.length !== state.total) ||
      !Number.isInteger(state.next) || state.next < 0 || state.next > saved.indices.length ||
      !Array.from(saved.rows).every(row => row?.item && typeof row.item === 'object') ||
      !Array.from(saved.indices).every(index => Number.isInteger(index) && saved.rows[index]?.item)) {
    throw new Error('Não foi possível recuperar o lote guardado. Descarte o lote e inicie uma nova preparação.');
  }
  return { job: { ...saved, ...state }, ...(files && { entries: files.result }) };
}

export function saveZipStep(job, next, entry, changes = {}) {
  return transaction(true, (current, jobs, entries, result) => {
    if (current?.id !== job.id || current.next !== job.next || current.done) {
      throw new Error('O ZIP guardado mudou em outra aba.');
    }
    if (entry) entries.put(entry, job.next);
    const updated = { ...current, ...changes, next };
    jobs.put(updated, 'state');
    result({ ...job, ...updated });
  });
}

export function noteDriveStageFailure(job, issue) {
  return transaction(true, (current, jobs, _entries, result) => {
    if (current?.id !== job.id || current.next !== job.next || !current.driveOnly) {
      throw new Error('O lote guardado mudou em outra aba.');
    }
    const updated = { ...current, driveIssue: issue };
    jobs.put(updated, 'state');
    result({ ...job, ...updated });
  });
}

export function pinDriveStage(job, account) {
  return transaction(true, (current, jobs) => {
    if (current?.id !== job.id || !current.driveOnly || (current.driveAccount && current.driveAccount !== account)) {
      throw new Error('Retome com a mesma conta do Drive do lote guardado.');
    }
    if (!current.driveAccount) jobs.put({ ...current, driveAccount: account }, 'state');
  });
}

// Retire bytes only after the Drive receipts are durable. Keep original entry
// indices so existing reservations, names and history keys remain valid.
export function finishDriveStage(job, saved, retryMissing = false, deferred = []) {
  return transaction(true, (current, jobs, entries, result) => {
    if (current?.id !== job.id || current.next !== job.next || !current.driveOnly ||
        (!current.done && !current.driveStageReady)) {
      throw new Error('O lote guardado mudou em outra aba.');
    }
    const all = entries.getAll();
    all.onsuccess = () => {
      let next = current.next;
      let conflicts = 0;
      const deferredByIndex = new Map(deferred.flatMap(({ indices, issue }) => indices.map(index => [index, issue])));
      for (const entry of all.result) {
        if (deferredByIndex.has(entry.index)) {
          entries.put({ index: entry.index, failure: { codigo: 'drive_name_conflict',
            nome: entry.originalFilename, pagina: job.rows[job.indices[entry.index]].item.page,
            motivo: deferredByIndex.get(entry.index) } }, entry.index);
          conflicts++;
        } else if (entry.blob) entries.put({ index: entry.index, uploaded: true, name: entry.name }, entry.index);
        else if (retryMissing && entry.failure) {
          entries.delete(entry.index);
          next = Math.min(next, entry.index);
        } else if (entry.failure?.codigo === 'drive_name_conflict') conflicts++;
      }
      const done = next === job.indices.length;
      const updated = { ...current, next, bytes: 0, blocked: null, done, driveStageReady: false, driveIssue: null,
        drivePending: !done || conflicts > 0, driveConflicts: conflicts, driveSaved: (current.driveSaved ?? 0) + saved };
      jobs.put(updated, 'state');
      result({ ...job, ...updated });
    };
  });
}

export function withZipLock(task) {
  if (!navigator.locks?.request) return task();
  return navigator.locks.request(storage, { ifAvailable: true }, lock => {
    if (!lock) throw new Error('A Íris está preparando um ZIP em outra aba.');
    return task();
  });
}
