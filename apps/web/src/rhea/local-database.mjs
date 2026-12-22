// Reopen a stale connection before starting a transaction. Once a transaction
// exists, its caller owns completion and abort handling, including writes.
export function localTransactions(name, version, stores, signal) {
  let opening;

  function connect() {
    if (opening) return opening;
    let blocked = false;
    const pending = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        for (const definition of stores) {
          const [store, options] = typeof definition === 'string' ? [definition] : definition;
          if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, options);
        }
      };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Feche as outras abas do Olympus para liberar o armazenamento local e tente novamente.'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked || signal?.aborted) {
          db.close();
          if (signal?.aborted) reject(signal.reason);
          return;
        }
        const close = () => db.close();
        signal?.addEventListener('abort', close, { once: true });
        const forget = () => {
          if (opening === pending) opening = undefined;
          signal?.removeEventListener('abort', close);
        };
        db.onclose = forget;
        db.onversionchange = () => { forget(); db.close(); };
        resolve(db);
      };
    });
    opening = pending;
    void pending.catch(() => {
      if (opening === pending) opening = undefined;
    });
    return pending;
  }

  return async (names, mode, options) => {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const pending = connect();
      const db = await pending;
      signal?.throwIfAborted();
      try {
        const transaction = db.transaction(names, mode, options);
        if (signal) {
          const abort = () => {
            try { transaction.abort(); } catch { /* The transaction has already finished. */ }
          };
          const forget = () => signal.removeEventListener('abort', abort);
          signal.addEventListener('abort', abort, { once: true });
          transaction.addEventListener('complete', forget, { once: true });
          transaction.addEventListener('abort', forget, { once: true });
        }
        return transaction;
      } catch (error) {
        if (error.name !== 'InvalidStateError') throw error;
        if (opening === pending) opening = undefined;
        if (attempt === 1) {
          throw new Error('O navegador fechou a conexão com o armazenamento local. Tente a operação novamente.', { cause: error });
        }
      }
    }
  };
}
