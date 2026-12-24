import test from 'node:test';
import assert from 'node:assert/strict';
import { hyperionRead } from '../src/rhea/mcp/hyperion-read.mjs';
import { names } from '../src/rhea/mcp/security.mjs';
import { folderType } from '../src/rhea/drive-files.mjs';

const image = { id: 'fixture-image', name: 'Study fixture p2.png', mimeType: 'image/png', size: '42', parents: ['fixture-folder'],
  trashed: false, md5Checksum: 'a'.repeat(32), sha256Checksum: 'b'.repeat(64), imageMediaMetadata: { width: 1000, height: 1200 },
  description: 'unrequested text', capabilities: { canEdit: true }, webContentLink: 'https://example.invalid/file' };
const directory = { id: 'fixture-folder', name: 'Illustrations', mimeType: folderType, trashed: false };

test('Hyperion returns bounded metadata, checksums, dimensions, and pagination without uploading or exposing content', async () => {
  const calls = [];
  const service = hyperionRead('read-token', async (input, options) => {
    const url = new URL(input); calls.push(url);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer read-token');
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(url.searchParams.has('alt'), false);
    assert.equal(url.searchParams.get('fields').includes('description'), false);
    if (url.pathname.endsWith('/fixture-folder') || url.pathname.endsWith('/root')) return Response.json(directory);
    if (url.pathname.endsWith('/fixture-image')) return Response.json(image);
    return Response.json({ files: [image], nextPageToken: 'next-page' });
  });
  const found = await service.list({ folder_id: 'fixture-folder', page: 'from-page', page_size: 5, kind: 'image' });
  assert.equal(found.module, 'Hyperion');
  assert.equal(found.readOnly, true);
  assert.equal(found.next, 'next-page');
  assert.equal(found.files[0].name, image.name);
  assert.equal(found.files[0].md5, image.md5Checksum);
  assert.equal(found.files[0].sha256, image.sha256Checksum);
  assert.equal(found.files[0].width, 1000);
  assert.equal(found.files[0].can, undefined);
  assert.equal(found.files[0].description, undefined);
  assert.equal(found.files[0].webContentLink, undefined);
  assert.equal(calls[1].searchParams.get('q'), "trashed = false and 'fixture-folder' in parents and mimeType contains 'image/'");
  assert.equal(calls[1].searchParams.get('pageSize'), '5');
  assert.equal(calls[1].searchParams.get('pageToken'), 'from-page');
  assert.equal((await service.info({ file_id: 'fixture-image' })).file.height, 1200);
  await service.search({ query: "artist's study", kind: 'folder' });
  const q = calls.at(-1).searchParams.get('q');
  assert.equal(q, "trashed = false and name contains 'artist\\'s study' and mimeType = '" + folderType + "'");
  assert.equal(q.includes('in parents'), false);
  await service.list({});
  assert.equal(calls.at(-2).pathname.endsWith('/root'), true);
});

test('Hyperion refuses incomplete results, missing metadata, invalid scopes of a folder, and oversized pages', async () => {
  const service = hyperionRead('read-token', async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/fixture-folder')) return Response.json(image);
    if (url.pathname.endsWith('/fixture-image')) return Response.json({ ...image, trashed: true });
    return Response.json({ files: [], incompleteSearch: true });
  });
  await assert.rejects(service.search({ query: 'Study' }), { status: 503 });
  await assert.rejects(service.list({ folder_id: 'fixture-folder' }), { status: 404 });
  await assert.rejects(service.info({ file_id: 'fixture-image' }), { status: 404 });
  await assert.rejects(service.list({ page_size: 41 }), { status: 400 });
  await assert.rejects(service.search({ query: ' ' }), { status: 400 });
});

test('Olympus preserves RHEA and Private Relay scopes and maps legacy full-drive calls to Hyperion', () => {
  for (const prefix of ['rhea', 'relay']) {
    const n = names(prefix);
    assert.equal(n.publicTool('rhea_list_folder'), prefix + '_list_folder');
    assert.equal(n.publicTool('hyperion_list_folder'), 'hyperion_list_folder');
    assert.equal(n.internalTool('hyperion_list_folder'), 'hyperion_list_folder');
    assert.equal(n.internalTool(prefix + '_full_drive_list'), 'hyperion_list_folder');
    assert.equal(n.internalTool(prefix + '_full_drive_search'), 'hyperion_search_files');
    assert.equal(n.scope.read, prefix + ':read');
    assert.equal(n.validScope('hyperion:read'), false);
  }
});
