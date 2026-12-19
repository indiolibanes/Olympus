import { apiPath, headerName } from '../host.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { irisStorageLifetime, verifyIrisOwner } from './local-owner.mjs';
import { recordActivity } from '../activity/journal.mjs';

async function request(action, { account, value, after, signal } = {}) {
  const query = new URLSearchParams({ background: action, ...(after === undefined ? {} : { after }) });
  const response = await fetch(apiPath('iris') + '?' + query, {
    method: action === 'status' ? 'GET' : 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', ...(account ? { [headerName('Account')]: account } : {}) },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'O servidor não confirmou o envio em segundo plano.');
  return result;
}

const counted = (value, one, many) => value ? ' ' + value + ' ' + (value === 1 ? one : many) + '.' : '';
// Pending files may be sent again; refused ones need a change first. Older jobs only report failures.
export function unconfirmed({ total, next, failed, pending = failed, issue }) {
  return counted(pending + total - next, 'pendente', 'pendentes') + counted(failed - pending, 'recusada', 'recusadas') +
    (failed && issue ? ' ' + issue : '');
}

export function mountBackgroundArchive(show, { onChange, saveHistory }) {
  let available = false;
  let job;
  let boundAccount;
  let timer;
  let polling;
  let closed = false;
  let submission;
  let cursor = 0;
  let observed;
  let feedback = { active: false, cancelDisabled: false, message: '', previous: null };
  const busy = () => ['queued', 'running'].includes(job?.state);

  function render() {
    const active = busy();
    const progress = job ? 'Arquivos salvos no Drive: ' + job.confirmed + ' de ' + job.total + '.' : '';
    feedback = {
      active,
      cancelDisabled: Boolean(job?.cancelRequested),
      message: active ? 'Em segundo plano · ' + progress +
        (job.cancelRequested ? ' Encerrando após o arquivo atual…' : ' O envio continua com a aba minimizada.') : '',
      previous: job && !active ? progress + unconfirmed(job) +
        ({ canceled: ' Envio interrompido.', expired: ' Sessão do envio expirada.' }[job.state] ?? '') : null,
    };
    show(feedback);
    onChange();
  }

  async function refresh() {
    clearTimeout(timer);
    if (closed || polling || document.hidden) return;
    polling = true;
    try {
      await verifyIrisOwner();
      const result = await request('status', { after: cursor, signal: irisStorageLifetime });
      irisStorageLifetime.throwIfAborted();
      if (boundAccount !== result.account) {
        if (cursor) {
          cursor = 0;
          observed = undefined;
          boundAccount = result.account;
          job = result.job;
          return;
        }
        observed = undefined;
        boundAccount = result.account;
      }
      available = result.available === true;
      job = result.job;
      if (job && job.id !== observed) {
        observed = job.id;
        if (cursor) {
          cursor = 0;
          return;
        }
      }
      if (job && boundAccount && cursor < job.next) {
        for (const { file, at, path, historyKey } of job.receipts) {
          await saveHistory([historyKey], { downloadAt: at, favoritedAt: at });
          await recordActivity('iris', boundAccount, { id: job.id, type: 'iris-drive', at, label: 'Íris' },
            { key: file.id, at, name: file.name, to: path, result: 'confirmed' });
        }
        cursor = Math.min(job.next, cursor + 25);
      }
      render();
    } catch {
      if (busy()) {
        feedback = { ...feedback, message: 'O estado do envio será conferido quando a conexão voltar.' };
        show(feedback);
      }
    } finally {
      polling = false;
      if (!closed && (busy() || (job && cursor < job.next))) timer = setTimeout(refresh, 4000);
    }
  }

  async function start(items, signal) {
    const session = await driveClient().session(signal);
    if (!session.connected || !session.account) throw new Error('Conecte o Meu Drive para guardar as ilustrações.');
    const tokens = items.map(item => item.token);
    if (submission?.account !== session.account || submission.tokens.length !== tokens.length ||
        tokens.some((token, i) => token !== submission.tokens[i])) {
      submission = { id: crypto.randomUUID(), tokens, account: session.account };
    }
    const result = await request('start', { account: session.account, value: {
      id: submission.id, tokens,
    }, signal });
    submission = undefined;
    boundAccount = session.account;
    job = result.job;
    cursor = 0;
    render();
    void refresh();
  }

  async function cancel() {
    if (!busy()) return;
    feedback = { ...feedback, cancelDisabled: true };
    show(feedback);
    try {
      await request('cancel', { account: boundAccount, value: { id: job.id } });
      void refresh();
    } catch (error) {
      feedback = { ...feedback, message: error.message, cancelDisabled: false };
      show(feedback);
    }
  }
  show(feedback);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);
  const stop = () => { closed = true; clearTimeout(timer); };
  window.addEventListener('pagehide', stop);
  irisStorageLifetime.addEventListener('abort', stop, { once: true });
  window.addEventListener('pageshow', () => { closed = false; void refresh(); });
  return { start, cancel, busy, available: () => available };
}
