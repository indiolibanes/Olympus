// Run with MINIFLARE_DIR pointing at the isolated installation used for the workerd checks.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const { Miniflare } = createRequire(process.env.MINIFLARE_DIR + '/package.json')('miniflare');
const { build } = require('esbuild');
const bundled = await build({ absWorkingDir: app, stdin: { resolveDir: app, contents: `
  import { DurableObject } from 'cloudflare:workers';
  import { irisRequest } from './src/rhea/iris/server.mjs';
  import { irisBackgroundRequest, jobResponse } from './src/rhea/iris/background-api.mjs';
  import { archiveBackgroundItem } from './src/rhea/iris/background-drive.mjs';
  import { archiveJobs } from './src/rhea/iris/background-jobs.mjs';
  const secret = 's'.repeat(40);
  const sessionFor = async actor => ({ session: { token: 'fixture-token', account: actor, linkId: 'link-' + actor } });
  export class TestArchive extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      this.jobs = archiveJobs(ctx.storage, (...args) => archiveBackgroundItem({
        links: { session: sessionFor }, mappings: { root: null, artists: [] },
      }, ...args));
    }
    async fetch(request) { return this.jobs.request(new URL(request.url).pathname.slice(1), await request.json()); }
    async alarm() { await this.jobs.alarm(); }
  }
  export default { fetch(request, env) {
    const sub = new URL(request.url).pathname.split('/')[1];
    const identity = ['actor-a', 'actor-b'].includes(sub) ? { sub, exp: Math.floor(Date.now() / 1000) + 60 } : null;
    return new URL(request.url).searchParams.has('background')
      ? irisBackgroundRequest(request, env.JOBS, identity, sessionFor, 'X-Rhea-Account', { secret })
      : irisRequest(request, { sub: identity?.sub, secret });
  } };
` }, bundle: true, write: false, format: 'esm', external: ['cloudflare:workers'] });

const bucket = new Map();
const reserved = new Map();
const gallery = 'https://danbooru.donmai.us/posts/42';
// Large enough to stream in many chunks: a few bytes never exercise the pipe to the Drive.
const original = new Uint8Array(1_500_000).map((_, i) => i % 251);
original.set([255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0]);
const md5 = createHash('md5').update(original).digest('hex');
const hashName = md5 + '.jpg';
const originalUrl = 'https://cdn.donmai.us/original/ab/00/' + hashName;
const folderType = 'application/vnd.google-apps.folder';
for (const [id, name, parent] of [['root1', 'Illusts', 'drive-root'], ['dan01', 'Danbooru', 'root1'], ['art01', 'artist', 'dan01']]) {
  bucket.set(id, { id, name, parents: [parent], mimeType: folderType, capabilities: { canAddChildren: true } });
}
const hashOnly = process.env.IRIS_HASH_ONLY === '1';
const expectedName = hashOnly ? '001-Character (Series) [42].jpg' : 'Aquarela.jpg';
let put = 0;
const mf = new Miniflare({
  modules: true, script: bundled.outputFiles[0].text, compatibilityDate: '2026-08-06',
  durableObjects: { JOBS: { className: 'TestArchive', useSQLite: true } },
  outboundService: async request => {
    const url = new URL(request.url);
    if (url.hostname === 'danbooru.donmai.us') return Response.json({
      id: 42, md5, rating: 'g', tag_string_artist: 'artist', tag_string_character: 'character', tag_string_copyright: 'series', file_url: originalUrl, file_size: original.length,
      source: 'https://artist.example/work',
    });
    if (url.href === originalUrl) {
      await wait(200);
      return new Response(original, { headers: { 'Content-Length': String(original.length),
        'Content-Type': 'image/jpeg', ...(!hashOnly && { 'Content-Disposition': 'attachment; filename="Aquarela.jpg"' }) } });
    }
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(request.headers.get('Authorization'), 'Bearer fixture-token');
    if (url.pathname === '/drive/v3/files/generateIds') return Response.json({ ids: ['drive-image-a'] });
    if (url.pathname.startsWith('/drive/v3/files/')) {
      const file = bucket.get(url.pathname.split('/').at(-1));
      return file ? Response.json(file) : new Response(null, { status: 404 });
    }
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q');
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const name = /name (?:=|contains) '([^']+)'/.exec(q)?.[1];
      return Response.json({ files: [...bucket.values()].filter(file =>
        (parent === undefined || file.parents.includes(parent)) && (name === undefined || file.name === name)) });
    }
    assert.equal(url.pathname, '/upload/drive/v3/files');
    if (request.method === 'POST') {
      const draft = await request.json();
      assert.equal(draft.name, expectedName);
      assert.deepEqual(draft.parents, ['art01']);
      assert.match(draft.description, /artist\.example\/work/);
      reserved.set(draft.id, draft);
      return new Response(null, { headers: { Location: url.origin + url.pathname + '?upload_id=' + draft.id } });
    }
    const draft = reserved.get(url.searchParams.get('upload_id'));
    assert.ok(draft);
    assert.ok(Buffer.from(await request.arrayBuffer()).equals(original), "Drive received the original bytes");
    assert.equal(request.headers.get('Content-Range'), 'bytes 0-' + (original.length - 1) + '/' + original.length);
    put++;
    bucket.set(draft.id, { ...draft, size: original.length, md5Checksum: md5 });
    // Simulate Drive committing the file and dropping the success response.
    return new Response(null, { status: 503 });
  },
});
const call = (actor, query, data = {}) => mf.dispatchFetch('http://localhost/' + actor + query, {
  method: query === '?background=status' ? 'GET' : 'POST',
  headers: { Origin: 'http://localhost', 'Content-Type': 'application/json', 'X-Rhea-Account': actor },
  ...(query === '?background=status' ? {} : { body: JSON.stringify(data) }),
});
async function finished(actor) {
  for (let i = 0; i < 100; i++) {
    const status = await (await call(actor, '?background=status')).json();
    if (status.job?.state === 'finished' || status.job?.state === 'canceled') return status.job;
    await wait(100);
  }
  throw new Error('Archive did not finish');
}
try {
  const { items: [entry] } = await (await call('actor-a', '', { mode: 'scan', url: gallery })).json();
  assert.equal(entry.name, hashName);
  const direct = await call('actor-a', '', { mode: 'file', token: entry.token, resume: true });
  assert.equal(direct.status, 200);
  assert.equal(Number(direct.headers.get('Content-Length')), original.length);
  assert.equal(createHash('md5').update(new Uint8Array(await direct.arrayBuffer())).digest('hex'), md5);
  const id = '09a6d35e-09b1-4112-ac19-a9d6b90e1adf';
  const submitted = { id, tokens: [entry.token] };
  const started = await call('actor-a', '?background=start', submitted);
  assert.equal(started.status, 200);
  assert.equal((await started.json()).job.id, id);
  assert.equal(put, 0, 'The submission returned before Drive was written');
  // The original request is over. The independent alarm completes the transfer.
  assert.equal((await (await call('actor-b', '?background=status')).json()).job, null);
  await wait(7500);
  const completed = await finished('actor-a');
  assert.equal(completed.confirmed, 1);
  assert.equal(completed.receipts[0].file.name, expectedName);
  assert.equal(completed.receipts[0].historyKey, entry.historyKey);
  assert.equal((await (await call('actor-a', '?background=start', submitted)).json()).job.confirmed, 1);
  const stolen = await call('actor-b', '?background=start', submitted);
  assert.equal(stolen.status, 403);
  assert.equal((await (await call('actor-b', '?background=status')).json()).job, null);
  assert.equal(put, 1, 'Retries and a different subject did not upload again');
  console.log('PASS: direct streaming, independent workerd alarm, subject isolation, preserved name and bytes, recovery after an uncertain commit.');
} finally {
  await mf.dispose();
}
