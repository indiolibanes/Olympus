import { host } from '../host.mjs';

// Browser-side keeping of the recognition model and of Pixiv authorship already confirmed. Failure is never fatal: the page then
// simply asks again, so every call resolves to a fallback instead of throwing.
let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(host.storage + '-gdrive', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('models');
      request.result.createObjectStore('authors');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(store, mode, action) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      try {
        const result = action(transaction.objectStore(store));
        transaction.oncomplete = () => resolve(result());
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } catch {
    opening = undefined;
    return undefined;
  }
}

const value = request => () => request.result;
export const putValue = (store, key, item) => run(store, 'readwrite', objects => value(objects.put(item, key)));
export const allValues = async store => (await run(store, 'readonly', objects => value(objects.getAll()))) ?? [];

export const readStoredModel = () => run('models', 'readonly', objects => {
  const model = objects.get('model');
  const tags = objects.get('tags');
  return () => ({ model: model.result, tags: tags.result });
});

export const storeModel = (model, tags) => run('models', 'readwrite', objects => {
  objects.put(model, 'model');
  objects.put(tags, 'tags');
  return () => true;
});

export const removeStoredModel = () => run('models', 'readwrite', objects => {
  objects.delete('model');
  objects.delete('tags');
  return () => true;
});
