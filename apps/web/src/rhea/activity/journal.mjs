import { host } from '../host.mjs';

let opening;
const dayFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const retainedActions = 100;
const retainedDays = 400;
export const localDay = at => dayFormat.format(at);
export const activityChange = 'rhea:activity-changed';
const empty = () => ({ actions: [], days: {} });

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(host.storage + '-activity', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('journal');
      request.result.createObjectStore('transfers');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Feche as abas antigas para abrir o histórico.'));
  }).catch(error => { opening = null; throw error; });
  return opening;
}

async function transaction(store, write, key, change) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, write ? 'readwrite' : 'readonly', write ? { durability: 'strict' } : {});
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
  return transaction('journal', false, [scope, account], value => value ?? empty());
}

export async function recordActivity(scope, account, action, receipt) {
  await transaction('journal', true, [scope, account], previous => reduceActivity(previous ?? empty(), action, receipt));
  document.dispatchEvent(new CustomEvent(activityChange, { detail: { scope, account } }));
}

export function irisTransfers(account, job) {
  const key = item => [account, job, item];
  return {
    get: item => transaction('transfers', false, key(item), value => value),
    save: (item, state) => transaction('transfers', true, key(item), () => state),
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
