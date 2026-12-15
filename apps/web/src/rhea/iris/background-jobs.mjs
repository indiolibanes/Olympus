import { jobResponse } from './background-api.mjs';

const receiptLifetime = 24 * 3600_000;
const itemKey = index => 'item:' + index;
const isWorking = job => job?.state === 'queued' || job?.state === 'running';
const pendingItem = ({ source, historyKey = source?.historyKey, reservation }) =>
  ({ failed: true, historyKey, ...(reservation && { reservation }) });
// The source or the Drive said no. Anything else is unanswered and may be sent again.
const isRefusal = status => status >= 400 && status < 500 && ![401, 408, 429].includes(status);
const sameLink = (left, right) => Boolean(left) && left.sub === right.sub && left?.account === right.account && left?.linkId === right.linkId;

export function archiveJobs(storage, archive, orderArtist) {
  async function status(job, after) {
    const receipts = [];
    for (let i = after; i < job.next && i < after + 25; i++) {
      const item = await storage.get(itemKey(i));
      if (item?.receipt) receipts.push({ index: i, ...item.receipt });
    }
    return jobResponse({ available: true, job: { id: job.id, state: job.state, next: job.next, total: job.total,
      confirmed: job.confirmed, failed: job.failed, pending: job.pending, issue: job.issue, orderPending: Boolean(job.folders?.length && job.next === job.total), cancelRequested: job.cancelRequested, receipts } });
  }

  async function request(action, input) {
    const current = await storage.get('job');
    if (action === 'status') {
      const after = Number.isInteger(input.after) && input.after >= 0 ? input.after : 0;
      return sameLink(current, input) ? status(current, after) : jobResponse({ available: true, job: null });
    }
    if (action === 'cancel') {
      if (!sameLink(current, input) || current.id !== input.job.id) return jobResponse({ error: 'Lote indisponível.' }, 404);
      if (isWorking(current)) await storage.put('job', { ...current, cancelRequested: true });
      return jobResponse({ available: true });
    }
    if (action !== 'start') return jobResponse({ error: 'Operação indisponível.' }, 404);
    if (current?.id === input.job.id && sameLink(current, input)) return status(current, 0);
    if (isWorking(current)) return jobResponse({ error: 'Já há um envio em segundo plano para esta conta.' }, 409);

    const { id, items } = input.job;
    const { sub, account, linkId, deadline } = input;
    const job = { id, sub, account, linkId, deadline, total: items.length, bytes: 0, state: 'queued', next: 0, confirmed: 0, failed: 0, pending: 0 };
    await storage.transaction(async tx => {
      const existing = await tx.get('job');
      if (existing?.id === id || isWorking(existing)) throw new Error('Concurrent job');
      // A file still pending from the previous batch keeps its reserved Drive ID, which is checked before writing.
      const reserved = new Map();
      if (existing) {
        for (let i = 0; i < existing.total; i++) {
          const old = await tx.get(itemKey(i));
          if (old?.reservation && existing.account === account) reserved.set(old.historyKey, old.reservation);
          await tx.delete(itemKey(i));
        }
      }
      if (sameLink(existing, job) && existing.folders?.length) job.folders = existing.folders;
      await tx.put('job', job);
      for (let i = 0; i < items.length; i += 64) {
        await tx.put(Object.fromEntries(items.slice(i, i + 64).map((source, k) => {
          const reservation = reserved.get(source.historyKey);
          return [itemKey(i + k), { source, ...(reservation && { reservation }) }];
        })));
      }
      await tx.setAlarm(Date.now());
    });
    return status(job, 0);
  }

  async function finish(job, state) {
    await storage.transaction(async tx => {
      // Processed items already contain receipts or failures instead of source descriptors.
      for (let i = job.next; i < job.total; i++) {
        const item = await tx.get(itemKey(i));
        // The file in flight when the batch stopped may already be in the Drive.
        if (item?.reservation) await tx.put(itemKey(i), pendingItem(item));
        else await tx.delete(itemKey(i));
      }
      await tx.put('job', { ...job, state });
      await tx.setAlarm(Date.now() + receiptLifetime);
    });
  }

  async function alarm() {
    const job = await storage.get('job');
    if (!job) return;
    if (!isWorking(job)) {
      await storage.transaction(async tx => {
        if ((await tx.get('job'))?.id !== job.id) return;
        await tx.delete('job');
        for (let i = 0; i < job.total; i += 64) {
          await tx.delete(Array.from({ length: Math.min(64, job.total - i) }, (_, k) => itemKey(i + k)));
        }
      });
      return;
    }
    if (!job.cancelRequested && Date.now() < job.deadline && job.next === job.total && job.folders?.length && orderArtist) {
      await storage.setAlarm(Math.min(job.deadline, Date.now() + 120_000));
      try {
        const result = await orderArtist(job, job.folders[0],
          AbortSignal.timeout(Math.min(100_000, Math.max(1, job.deadline - Date.now()))));
        const current = await storage.get('job');
        await storage.put('job', { ...current, orderAttempts: 0, folders: result.complete ? job.folders.slice(1) : job.folders });
        await storage.setAlarm(Date.now() + 1100);
      } catch (error) {
        const current = await storage.get('job');
        if ((job.orderAttempts ?? 0) >= 2 || [401, 403].includes(error.status)) {
          await finish({ ...current, issue: 'Os arquivos foram salvos. A ordem de uma ou mais pastas ainda precisa ser atualizada.' }, 'finished');
        } else {
          await storage.put('job', { ...current, orderAttempts: (job.orderAttempts ?? 0) + 1 });
          await storage.setAlarm(Math.min(job.deadline, Date.now() + 5000));
        }
      }
      return;
    }
    if (job.cancelRequested || Date.now() >= job.deadline || job.next === job.total) {
      const state = job.cancelRequested ? 'canceled' : Date.now() >= job.deadline ? 'expired' : 'finished';
      await finish(job.folders?.length ? { ...job, issue: job.issue ?? 'A ordem das pastas ainda precisa ser atualizada.' } : job, state);
      return;
    }
    const key = itemKey(job.next);
    const item = await storage.get(key);
    await storage.transaction(async tx => {
      const latest = await tx.get('job');
      await tx.put('job', { ...latest, state: 'running' });
    });
    // Leave a durable recovery trigger armed while the provider request is in flight.
    await storage.setAlarm(Math.min(job.deadline, Date.now() + 120_000));
    let result;
    let issue;
    let stop = false;
    let refused = false;
    try {
      result = await archive(job, item, reservation => storage.put(key, { ...item, reservation }),
        AbortSignal.timeout(Math.min(100_000, Math.max(1, job.deadline - Date.now()))));
    } catch (error) {
      stop = [401, 403, 429].includes(error.status);
      if ((error.status === 429 || !error.status || error.status >= 500) && (item.attempts ?? 0) < 2) {
        const active = await storage.get(key);
        await storage.put(key, { ...active, attempts: (item.attempts ?? 0) + 1 });
        await storage.setAlarm(Math.min(job.deadline, Date.now() + (item.attempts ? 30_000 : 5_000)));
        return;
      }
      issue = error.status ? error.message : 'O servidor não conseguiu confirmar o arquivo.';
      refused = isRefusal(error.status);
    }
    await storage.transaction(async tx => {
      const current = await tx.get('job');
      const active = await tx.get(key);
      await tx.put(key, result ? { receipt: result } : refused ? { failed: true } : pendingItem(active));
      const folders = orderArtist && result?.folder ? [...new Set([...(current.folders ?? []), result.folder])] : current.folders;
      await tx.put('job', { ...current, ...(folders && { folders }), next: current.next + 1, confirmed: current.confirmed + Number(Boolean(result)),
        bytes: current.bytes + (result?.file.size ?? 0), failed: current.failed + Number(!result), pending: (current.pending ?? 0) + Number(!result && !refused), issue: issue ?? current.issue, ...(stop && { cancelRequested: true }) });
      await tx.setAlarm(Date.now() + 1100);
    });
  }
  return { request, alarm };
}
