import assert from 'node:assert/strict';
import { test } from 'node:test';
import { host } from '../src/rhea/host.mjs';
import { oauthReturnCode, watchOAuthTabReturn } from '../src/rhea/oauth-tab-sync.mjs';

class Target {
  constructor() { this.handlers = new Map(); }
  addEventListener(name, fn) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    this.handlers.get(name).add(fn);
  }
  removeEventListener(name, fn) { this.handlers.get(name)?.delete(fn); }
  emit(name, value) { for (const fn of this.handlers.get(name) ?? []) fn(value); }
}
class Channel extends Target {
  constructor(name, peers) { super(); this.name = name; this.peers = peers; this.closed = false; peers.push(this); }
  postMessage(data) {
    for (const peer of this.peers) {
      if (peer !== this && peer.name === this.name && !peer.closed) peer.emit('message', { data });
    }
  }
  close() { this.closed = true; }
}
function context(search = '') {
  const win = new Target(); win.location = { search };
  const doc = new Target(); doc.hidden = false;
  return { win, doc };
}

test('accepts only a single fixed OAuth outcome code', () => {
  assert.equal(oauthReturnCode('?drive=connected'), 'connected');
  assert.equal(oauthReturnCode('?drive=oauth_state'), 'oauth_state');
  assert.equal(oauthReturnCode('?drive=oauth_drive&other=1'), 'oauth_drive');
  assert.equal(oauthReturnCode('?drive=custom_code'), null);
  assert.equal(oauthReturnCode('?drive=connected&drive=oauth_state'), null);
  assert.equal(oauthReturnCode(''), null);
});

test('notifies original tab of successful callback without transferring credentials', () => {
  const peers = [];
  const makeChannel = name => new Channel(name, peers);
  const original = context(); const returned = context('?drive=connected');
  const got = [];
  const stopOriginal = watchOAuthTabReturn({ ...original, onReturn: code => got.push(code), makeChannel });
  const stopReturned = watchOAuthTabReturn({ ...returned, onReturn: () => {}, makeChannel });
  assert.deepEqual(got, ['connected']);
  assert.equal(Object.keys({ type: 'oauth-return', code: got[0] }).includes('token'), false);
  stopOriginal(); stopReturned();
});

test('forwards OAuth failure reason to original tab', () => {
  const peers = [];
  const makeChannel = name => new Channel(name, peers);
  const original = context(); const returned = context('?drive=oauth_client');
  const got = [];
  const stopOriginal = watchOAuthTabReturn({ ...original, onReturn: code => got.push(code), makeChannel });
  const stopReturned = watchOAuthTabReturn({ ...returned, onReturn: () => {}, makeChannel });
  assert.deepEqual(got, ['oauth_client']);
  stopOriginal(); stopReturned();
});

test('focus fallback works without BroadcastChannel, ignores hidden tabs and cleans up', () => {
  const { win, doc } = context(); const got = [];
  const stop = watchOAuthTabReturn({
    win, doc, onReturn: code => got.push(code),
    makeChannel: () => { throw Error('unsupported'); },
  });
  doc.hidden = true; win.emit('focus');
  assert.deepEqual(got, []);
  doc.hidden = false; win.emit('focus'); doc.emit('visibilitychange');
  assert.deepEqual(got, [null]);
  stop(); win.emit('focus');
  assert.deepEqual(got, [null]);
});

test('publishes only the fixed outcome on the host channel and rejects duplicate parameters', () => {
  const sent = [];
  for (const search of ['?drive=connected&drive=connected', '?drive=unknown', '?drive=oauth_scope&extra=synthetic']) {
    const channel = new Target();
    channel.postMessage = data => sent.push(data);
    const stop = watchOAuthTabReturn({
      ...context(search), onReturn: () => assert.fail('unexpected local echo'),
      makeChannel(name) {
        assert.equal(name, host.storage + '-oauth');
        return channel;
      },
    });
    stop();
  }
  assert.deepEqual(sent, [{ type: 'oauth-return', code: 'oauth_scope' }]);
});

test('only validated messages bypass the 750 ms focus throttle and cleanup blocks late delivery', t => {
  const { win, doc } = context();
  const channel = new Target();
  const received = [];
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const stop = watchOAuthTabReturn({ win, doc, makeChannel: () => channel, onReturn: code => received.push(code) });
  const message = data => channel.emit('message', { data });
  win.emit('focus');
  now += 749;
  doc.emit('visibilitychange');
  for (const data of [null, {}, { type: 'other', code: 'connected' },
    { type: 'oauth-return', code: 'unlisted' }, { type: 'oauth-return', code: ['connected'] }]) message(data);
  message({ type: 'oauth-return', code: 'connected', ignored: 'synthetic' });
  assert.deepEqual(received, [null, 'connected']);
  now++;
  doc.emit('visibilitychange');
  assert.deepEqual(received, [null, 'connected', null]);
  stop();
  message({ type: 'oauth-return', code: 'connected' });
  assert.deepEqual(received, [null, 'connected', null]);
  assert.equal(win.handlers.get('focus').size, 0);
  assert.equal(doc.handlers.get('visibilitychange').size, 0);
});

test('a failed send closes the channel and leaves visible focus recovery available', () => {
  const { win, doc } = context('?drive=connected');
  const channel = new Target();
  let closes = 0;
  channel.close = () => { closes++; };
  channel.postMessage = () => { throw new Error('channel unavailable'); };
  const received = [];
  const stop = watchOAuthTabReturn({ win, doc, makeChannel: () => channel, onReturn: code => received.push(code) });
  win.emit('focus');
  stop();
  assert.equal(closes, 1);
  assert.deepEqual(received, [null]);
});

test('every listed outcome crosses tabs and close variants do not', () => {
  const outcomes = ['connected', 'oauth_state', 'oauth_consent', 'oauth_client', 'oauth_redirect', 'oauth_exchange',
    'oauth_code', 'oauth_grant', 'oauth_request', 'oauth_token_timeout', 'oauth_token_network', 'oauth_token_response',
    'oauth_token_rejected', 'oauth_token_redirect', 'oauth_scope', 'oauth_offline', 'oauth_link_changed', 'oauth_drive', 'erro'];
  const delivered = [];
  for (const code of [...outcomes, 'Connected', 'oauth_', 'erro ', 'oauth_token', 'toString']) {
    const peers = [];
    const makeChannel = name => new Channel(name, peers);
    const stopOriginal = watchOAuthTabReturn({ ...context(), onReturn: value => delivered.push(value), makeChannel });
    const stopReturned = watchOAuthTabReturn({ ...context('?drive=' + encodeURIComponent(code)), onReturn: () => {}, makeChannel });
    stopOriginal(); stopReturned();
  }
  assert.deepEqual(delivered, outcomes);
});

test('the returning tab does not notify itself and cleanup closes its channel', () => {
  const channel = new Target();
  const sent = [];
  let closes = 0;
  channel.postMessage = data => sent.push(data);
  channel.close = () => { closes++; };
  const received = [];
  const stop = watchOAuthTabReturn({ ...context('?drive=erro'), makeChannel: () => channel, onReturn: code => received.push(code) });
  assert.deepEqual([sent, received, closes], [[{ type: 'oauth-return', code: 'erro' }], [], 0]);
  stop();
  assert.equal(closes, 1);
});
