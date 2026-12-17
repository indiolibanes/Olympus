import assert from 'node:assert/strict';
import test from 'node:test';
import { createDriveConnection } from '../src/rhea/gdrive/connection.ts';

const A = 'synthetic-a', B = 'synthetic-b';
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const session = account => ({ configured: true, connected: true, account });
const library = id => ({ root: { id, name: 'Illusts' }, children: new Map(), branches: new Map() });

function setup(hooks = {}) {
  const seen = [];
  const client = {
    account: A,
    async session() { return session(this.account); },
    async disconnect() { seen.push(['disconnect']); },
  };
  const connector = createDriveConnection({
    client,
    cancelListing() {},
    setBusy(value) { seen.push(['busy', value]); },
    showConsent(message, retry) { seen.push(['consent', message, retry]); },
    showSession(info, collection) { seen.push(['session', info.account, collection?.root.id]); },
    afterSession() { seen.push(['ready']); },
    confirmDisconnect: async () => true,
    failure(error) { seen.push(['failure', error.message]); },
    ...hooks,
  });
  return { client, connector, seen };
}

test('a newer connection aborts the older request and owns the busy state', async () => {
  const old = deferred(), latest = deferred();
  const { connector, client, seen } = setup();
  const signals = [];
  client.session = signal => { signals.push(signal); return signals.length === 1 ? old.promise : latest.promise; };
  const first = connector.check();
  const second = connector.check();
  assert.equal(signals[0].aborted, true);
  old.resolve(session(A));
  await first;
  assert.deepEqual(seen, [['busy', true], ['busy', true]]);
  assert.equal(connector.scope(), null);
  client.account = B;
  latest.resolve(session(B));
  await second;
  assert.deepEqual(seen.slice(2), [['session', B, undefined], ['ready'], ['busy', false]]);
  assert.equal(connector.scope()?.account, B);
});

test('a late collection read cannot reopen a session closed by the consent gate', async () => {
  const found = deferred();
  let scan;
  const { connector, seen } = setup({ findCollection: signal => { scan = signal; return found.promise; } });
  const checking = connector.check();
  await Promise.resolve();
  connector.consent('Synthetic expiry');
  assert.equal(scan.aborted, true);
  found.resolve(library('late'));
  await checking;
  assert.deepEqual(seen, [['busy', true], ['busy', false], ['consent', 'Synthetic expiry', false]]);
  assert.equal(connector.scope(), null);
});

test('a disconnect confirmation from an earlier generation cannot disconnect the renewed account', async () => {
  const confirm = deferred();
  const { connector, seen } = setup({ confirmDisconnect: () => confirm.promise });
  await connector.check();
  const firstScope = connector.scope();
  const disconnect = connector.disconnect();
  await connector.check();
  assert.equal(connector.isCurrent(firstScope), false);
  confirm.resolve(true);
  await disconnect;
  assert.ok(seen.some(([kind]) => kind === 'failure'));
  assert.ok(!seen.some(([kind]) => kind === 'disconnect'));
});

test('late startup continuation stops on page disposal', async () => {
  const shown = deferred();
  const { connector, seen } = setup({ showSession: () => shown.promise });
  const checking = connector.check();
  await Promise.resolve();
  connector.dispose();
  shown.resolve();
  await checking;
  assert.deepEqual(seen, [['busy', true]]);
  assert.equal(connector.scope(), null);
});

for (const result of ['refused', 'accepted']) {
  test('a late disconnect ' + result + ' does not replace a newer consent state', async () => {
    const started = deferred();
    const { connector, client, seen } = setup();
    let finish;
    client.disconnect = () => new Promise((resolve, reject) => {
      finish = result === 'refused' ? () => reject(new Error('Synthetic 503')) : resolve;
      started.resolve();
    });
    await connector.check();
    seen.length = 0;
    const pending = connector.disconnect();
    await started.promise;
    connector.consent('Synthetic expiry', true);
    finish();
    await pending;
    assert.equal(connector.scope(), null);
    assert.deepEqual(seen, [['busy', true], ['busy', false], ['consent', 'Synthetic expiry', true]]);
  });
}

test('a refusal in the current disconnect attempt leaves the same account available', async () => {
  const { connector, client, seen } = setup();
  client.disconnect = async () => { throw new Error('Synthetic 503'); };
  await connector.check();
  const past = connector.scope();
  seen.length = 0;
  await connector.disconnect();
  assert.deepEqual(seen, [['busy', true], ['failure', 'Synthetic 503'], ['busy', false]]);
  assert.equal(connector.scope()?.account, A);
  assert.equal(connector.isCurrent(past), false);
});
