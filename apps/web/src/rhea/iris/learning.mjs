// The owner's lessons, kept in this browser (IndexedDB, next to the Shaft index): one record per taught image.
// The Íris and the Drive catalog share it, so a correction made in one improves the other.
import { irisTransactions, irisStorageLifetime } from './local-owner.mjs';
import { addLesson } from './learning-core.mjs';

const openTransaction = irisTransactions('iris-learning', [['lessons', { keyPath: 'id' }]]);

async function transact(mode, action) {
  const transaction = await openTransaction('lessons', mode);
  return new Promise((resolve, reject) => {
    const request = action(transaction.objectStore('lessons'));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? irisStorageLifetime.reason);
  });
}

// Read once and kept until something is written.
let cached = null;
export const lessons = () => irisStorageLifetime.aborted ? Promise.resolve([])
  : cached ??= transact('readonly', store => store.getAll()).catch(() => { cached = null; return []; });

export async function saveLesson(lesson) {
  const { saved, removed } = addLesson(await lessons(), lesson);
  cached = null;
  await transact('readwrite', store => { for (const id of removed) store.delete(id); store.put(saved); return null; });
  return saved;
}

export const forgetLesson = id => { cached = null; return transact('readwrite', store => store.delete(id)); };
export const forgetLessons = () => { cached = null; return transact('readwrite', store => store.clear()); };
