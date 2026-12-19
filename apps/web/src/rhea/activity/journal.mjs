import { host } from '../host.mjs';
import { localTransactions } from '../local-database.mjs';

import { irisTransactions } from '../iris/local-owner.mjs';

const openDriveTransaction = localTransactions(host.storage + '-activity', 1, ['journal', 'transfers']);
const openIrisTransaction = irisTransactions('iris-activity', ['journal', 'transfers']);
const dayFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const retainedActions = 100;
const retainedDays = 400;
export const localDay = at => dayFormat.format(at);
export const activityChange = 'rhea:activity-changed';
const empty = () => ({ actions: [], days: {} });

async function transaction(openTransaction, store, write, key, change) {
  const tx = await openTransaction(store, write ? 'readwrite' : 'readonly', write ? { durability: 'strict' } : {});
  return new Promise((resolve, reject) => {
    const records = tx.objectStore(store);
    const read = records.get(key);
    let value;
    let failure;
    read.onsuccess = () => {
      try {
        value = change(read.result);
        if (write) {
          if (value === undefined) records.delete(key);
          else records.put(value, key);
        }
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Falha ao guardar o histórico.'));
  });
}

export function reduceActivity(previous, action, receipt) {
  const days = { ...previous.days };
  const existing = previous.actions.find(row => row.id === action.id);
  if (existing?.receipts.some(row => row.key === receipt.key)) return previous;
  const entry = {
    ...action, at: existing?.at ?? action.at,
    updatedAt: Math.max(existing?.updatedAt ?? 0, receipt.at),
    receipts: [...(existing?.receipts ?? []), receipt],
  };
  if (action.type === 'iris-drive' && receipt.result === 'confirmed') {
    const day = localDay(receipt.at);
    days[day] = (days[day] ?? 0) + (receipt.count ?? 1);
  }
  const actions = [entry, ...previous.actions.filter(row => row.id !== entry.id)]
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, retainedActions);
  const totals = Object.fromEntries(Object.entries(days).sort(([a], [b]) => b.localeCompare(a)).slice(0, retainedDays));
  return { actions, days: totals };
}

export function readActivity(scope, account = '') {
  return transaction(scope === 'iris' ? openIrisTransaction : openDriveTransaction, 'journal', false, [scope, account], value => value ?? empty());
}

export async function recordActivity(scope, account, action, receipt) {
  await transaction(scope === 'iris' ? openIrisTransaction : openDriveTransaction, 'journal', true, [scope, account], previous => reduceActivity(previous ?? empty(), action, receipt));
  document.dispatchEvent(new CustomEvent(activityChange, { detail: { scope, account } }));
}

export function irisTransfers(account, job) {
  const key = item => [account, job, item];
  return {
    get: item => transaction(openIrisTransaction, 'transfers', false, key(item), value => value),
    save: (item, state) => transaction(openIrisTransaction, 'transfers', true, key(item), () => state),
    async readStates(items) {
      const tx = await openIrisTransaction('transfers', 'readonly');
      const records = tx.objectStore('transfers');
      const reads = items.map(item => records.get(key(item)));
      return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(reads.map(read => read.result));
        tx.onabort = () => reject(tx.error ?? new Error('Falha ao ler os recibos.'));
      });
    },
  };
}

export function dailyReport(days, period, date = new Date()) {
  const end = new Date(date);
  const first = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 12);
  const current = new Date(first);
  if (period === 'month') {
    first.setDate(1);
    current.setMonth(current.getMonth() + 1, 0);
  } else {
    first.setDate(first.getDate() - (first.getDay() + 6) % 7);
    current.setDate(first.getDate() + 6);
  }
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  current.setTime(Math.min(current.getTime(), today.getTime()));
  const rows = [];
  for (; first <= current; first.setDate(first.getDate() + 1)) {
    const day = localDay(first);
    rows.push({ day, count: days[day] ?? 0 });
  }
  return rows;
}
