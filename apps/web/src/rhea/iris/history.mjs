import { host } from '../host.mjs';
import { localTransactions } from '../local-database.mjs';

const openTransaction = localTransactions(host.storage + '-iris-downloads', 1, ['images']);

export function mergeHistory(previous = {}, changes = {}) {
  return {
    favoritedAt: previous.favoritedAt && changes.favoritedAt ? Math.min(previous.favoritedAt, changes.favoritedAt)
      : previous.favoritedAt ?? changes.favoritedAt ?? null,
    sourceAt: Math.max(previous.sourceAt || 0, changes.sourceAt || 0) || null,
    downloadAt: Math.max(previous.downloadAt || 0, changes.downloadAt || 0) || null,
  };
}

async function history(keys, changes) {
  if (!keys.length) return new Map();
  const transaction = await openTransaction('images', changes ? 'readwrite' : 'readonly');
  return new Promise((resolve, reject) => {
    const result = new Map();
    const images = transaction.objectStore('images');
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('O navegador interrompeu o acesso ao histórico da Íris.'));
    for (const key of keys) {
      const request = images.get(key);
      request.onsuccess = () => {
        const previous = request.result ?? {};
        if (!changes) {
          result.set(key, previous);
          return;
        }
        const updated = mergeHistory(previous, changes);
        images.put(updated, key);
        result.set(key, updated);
      };
    }
  });
}

export const readHistory = keys => history(keys);
export const recordHistory = (keys, changes) => history(keys, changes);
