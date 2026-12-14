import assert from 'node:assert/strict';
import { test } from 'node:test';
import { irisBackgroundRequest } from '../src/rhea/iris/background-api.mjs';

const id = '09a6d35e-09b1-4112-ac19-a9d6b90e1adf';
const secret = 'synthetic-key'.repeat(4);
async function signedSelection(sub) {
  const payload = Buffer.from(JSON.stringify({ file: 'https://cdn.donmai.us/original/aa/bb/fixture.jpg',
    archive: { platform: 'danbooru' }, archiveUntil: Date.now() + 60_000 })).toString('base64url');
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, bytes.encode(JSON.stringify(['rhea-iris', sub, payload]))));
  return payload + '.' + signature.toString('base64url');
}
const token = await signedSelection('actor-a');
const identity = { sub: 'actor-a', exp: Math.floor(Date.now() / 1000) + 3600 };
const background = (request, binding, identity, sessionFor) =>
  irisBackgroundRequest(request, binding, identity, sessionFor, 'X-Rhea-Account', { secret });
const sessionFor = async () => ({ session: { account: 'account-a', linkId: 'drive-link-a' } });
const post = (action, { origin = 'https://rhea.example', account = 'account-a', value = { id, tokens: [token] } } = {}) =>
  new Request('https://rhea.example/iris?background=' + action, {
    method: action === 'status' ? 'GET' : 'POST', headers: { Origin: origin, 'X-Rhea-Account': account },
    ...(action === 'status' ? {} : { body: JSON.stringify(value) }),
  });

test('the background route requires verified identity, same origin and the current Drive link', async () => {
  const started = [];
  const binding = { idFromName(sub) { assert.equal(sub, 'actor-a'); return sub; },
    get: () => ({ async fetch(_url, { body }) {
      started.push(JSON.parse(body));
      return Response.json({ available: true });
    } }),
  };
  assert.equal((await background(post('start'), binding, null, sessionFor)).status, 401);
  assert.equal((await background(post('start', { origin: 'https://elsewhere.example' }), binding, identity, sessionFor)).status, 403);
  assert.equal((await background(post('start', { account: 'other' }), binding, identity, sessionFor)).status, 409);
  assert.equal((await background(post('start', { value: { id, tokens: [token, token] } }), binding, identity, sessionFor)).status, 400);
  assert.equal((await background(post('start'), binding, identity,
    async () => ({ session: { account: 'account-a' } }))).status, 401);
  const foreign = await signedSelection('actor-b');
  assert.equal((await background(post('start', { value: { id, tokens: [foreign] } }), binding, identity, sessionFor)).status, 403);
  assert.equal(started.length, 0);
  const disabled = await background(post('status'), undefined, identity, () => assert.fail('Unbound route accessed credentials'));
  assert.deepEqual(await disabled.json(), { available: false });
  const request = post('start', { value: { id, tokens: [token], sub: 'spoofed', linkId: 'spoofed' } });
  assert.equal((await background(request, binding, identity, sessionFor)).status, 200);
  assert.equal(started[0].sub, 'actor-a');
  assert.equal(started[0].linkId, 'drive-link-a');
  assert.equal(started[0].job.items[0].platform, 'danbooru');
  assert.equal(started[0].job.items[0].file, 'https://cdn.donmai.us/original/aa/bb/fixture.jpg');
  assert.ok(!JSON.stringify(started[0]).includes(token));
});
