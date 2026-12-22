import { apiPath, host } from '../host.mjs';
import { localTransactions } from '../local-database.mjs';

const lifetime = new AbortController();
export const irisStorageLifetime = lifetime.signal;
const ownerFormat = /^[A-Za-z0-9_-]{1,128}$/;
let owner;
let verification;
let watching = false;
let identityChanges;
let identityRevision = 0;
let restoreProjection;

function suspendProjection() {
  if (!owner || restoreProjection) return;
  const body = document.body;
  const { hidden, inert } = body;
  body.inert = true;
  body.hidden = true;
  restoreProjection = () => {
    body.hidden = hidden;
    body.inert = inert;
    restoreProjection = undefined;
  };
}

function invalidate() {
  lifetime.abort();
  // Prevent the outgoing document, including its asynchronous callbacks, from
  // projecting another owner's records. A new document starts with no owner.
  document.body.inert = true;
  document.body.hidden = true;
  location.reload();
}

async function fetchOwner() {
  try {
    const response = await fetch(apiPath('status'), {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: AbortSignal.any([
        lifetime.signal, AbortSignal.timeout(10_000),
      ]),
    });
    if (response.ok) {
      const value = (await response.json())?.queueOwner;
      if (typeof value === 'string' && ownerFormat.test(value)) return value;
    }
  } catch {
    // Only a current status response can authorize opening an owner partition.
  }
}

function refresh() {
  if (verification) return verification;
  verification = (async () => {
    while (!lifetime.signal.aborted) {
      const revision = identityRevision;
      const verified = await fetchOwner();
      if (lifetime.signal.aborted) return undefined;
      // A peer established its session after this request began. Verify again
      // before allowing storage callers to use the older response.
      if (revision !== identityRevision) continue;
      if (owner && owner !== verified) {
        invalidate();
        return undefined;
      }
      if (!owner && verified) identityChanges?.postMessage('verified');
      owner = verified;
      restoreProjection?.();
      return owner;
    }
  })().finally(() => { verification = undefined; });
  return verification;
}

export async function readIrisOwner({ fresh = false } = {}) {
  if (lifetime.signal.aborted) return undefined;
  if (!watching) {
    watching = true;
    const check = () => {
      if (!document.hidden && !lifetime.signal.aborted) void refresh();
    };
    if (typeof BroadcastChannel === 'function') {
      identityChanges = new BroadcastChannel(host.storage + '-iris-identity');
      identityChanges.addEventListener('message', event => {
        // A peer's message carries no identity. Only the server can confirm it.
        if (event.data !== 'verified' || lifetime.signal.aborted) return;
        identityRevision++;
        suspendProjection();
        void refresh();
      });
      lifetime.signal.addEventListener('abort', () => identityChanges.close(), { once: true });
    }
    window.addEventListener('focus', check, { signal: lifetime.signal });
    window.addEventListener('pageshow', event => { if (event.persisted) check(); }, { signal: lifetime.signal });
    document.addEventListener('visibilitychange', check, { signal: lifetime.signal });
    const timer = setInterval(check, 30_000);
    lifetime.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  }
  return fresh ? refresh() : verification ?? owner ?? refresh();
}

export async function verifyIrisOwner() {
  if (!(await readIrisOwner({ fresh: true }))) {
    throw new Error('Entre novamente no Olympus para acessar os dados salvos da Íris.');
  }
}

export function irisStorageName(suffix) {
  return owner && !restoreProjection && !lifetime.signal.aborted ? host.storage + '-' + suffix + ':' + owner : undefined;
}

export async function requireIrisStorage(suffix) {
  await readIrisOwner();
  const name = irisStorageName(suffix);
  if (!name) throw new Error('Entre novamente no Olympus para acessar os dados salvos da Íris.');
  return name;
}

export function irisTransactions(suffix, stores) {
  let open;
  return async (names, mode, options) => {
    const name = await requireIrisStorage(suffix);
    irisStorageLifetime.throwIfAborted();
    open ??= localTransactions(name, 1, stores, irisStorageLifetime);
    return open(names, mode, options);
  };
}
