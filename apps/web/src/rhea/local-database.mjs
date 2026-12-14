// Reopen a stale connection before starting a transaction. Once a transaction
// exists, its caller owns completion and abort handling, including writes.
export function localTransactions(name, version, stores) {
  let opening;

  function connect() {
    if (opening) return opening;
    let blocked = false;
    const pending = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        for (const store of stores) {
          if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
        }
      };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Feche as outras abas da RHEA para liberar o armazenamento local e tente novamente.'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) {
          db.close();
          return;
        }
        const forget = () => { if (opening === pending) opening = undefined; };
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
      const pending = connect();
      const db = await pending;
      try {
        return db.transaction(names, mode, options);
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
