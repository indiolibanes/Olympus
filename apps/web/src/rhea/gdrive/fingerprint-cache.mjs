// Visual samples already computed, kept in this browser per workspace owner and Drive account, so a second review
// (or one resumed after the page was closed) only reads new or changed images. Losing the cache is never fatal.
import { irisTransactions } from '../iris/local-owner.mjs';

const store = 'samples';
const transaction = irisTransactions('fingerprints', [store]);
const stamp = file => file.md5 || file.version;
const key = (account, file) => account + ':' + file.id;

async function run(mode, action) {
  const opened = await transaction(store, mode);
  return new Promise((resolve, reject) => {
    opened.onerror = opened.onabort = () => reject(opened.error);
    const result = action(opened.objectStore(store));
    opened.oncomplete = () => resolve(result);
  });
}

export const fingerprintCache = {
  async read(account, files) {
    const found = new Map();
    if (!account || typeof indexedDB === 'undefined') return found;
    try {
      const requests = await run('readonly', objects => files.map(file => [file, objects.get(key(account, file))]));
      for (const [file, { result }] of requests) {
        if (result && stamp(file) && result.stamp === stamp(file)) found.set(file.id, result.fingerprint);
      }
    } catch { /* Read the images again. */ }
    return found;
  },
  async write(account, file, { ratio, pixels }) {
    if (!account || !stamp(file) || typeof indexedDB === 'undefined') return;
    try {
      await run('readwrite', objects => objects.put({ stamp: stamp(file), fingerprint: { ratio, pixels } }, key(account, file)));
    } catch { /* The next review reads this image again. */ }
  },
};
