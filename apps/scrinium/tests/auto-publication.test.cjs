// A note with `horologiarius: true` or `portfolio: true` is published by itself; `false` takes it back.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const {test} = require('node:test');

// Loads the whole plugin with a stand-in for Obsidian.
const notices = [];
let transport;
class Base { constructor() {} }
const obsidian = new Proxy({Notice: class { constructor(text) { notices.push(text); } },
  requestUrl: request => transport(request)}, {get: (target, key) => key in target ? target[key] : Base});
const file = path.join(__dirname, '../plugin/rhea-drive-backup/main.js');
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'obsidian' ? obsidian : load.call(this, name, ...rest); };
const plugin = new Module(file);
plugin._compile(fs.readFileSync(file, 'utf8'), file);
Module._load = load;
const Scrinium = plugin.exports.default ?? plugin.exports;

const blog = 'horologium/src/content/blog';
function github(files = {}) {
  const writes = [];
  const answer = (status, json) => ({status, json});
  const handler = async ({url, method, body}) => {
    const [, repo, rest] = /repos\/indiolibanes\/([a-z]+)(.*)$/.exec(url);
    const store = files[repo] ??= {};
    if (!rest) return answer(200, {private: repo === 'horologiarius', full_name: 'indiolibanes/' + repo});
    if (rest.startsWith('/git/trees/')) return answer(200, {tree: Object.keys(store).map(p => ({path: p}))});
    const target = decodeURIComponent(rest.slice('/contents/'.length).split('?')[0]);
    if (method === 'GET') return target in store ? answer(200, {type: 'file', encoding: 'base64', sha: 'sha:' + store[target],
      content: Buffer.from(store[target]).toString('base64')}) : answer(404);
    const data = JSON.parse(body);
    if (target in store && data.sha !== 'sha:' + store[target]) return answer(409);
    writes.push(method + ' ' + repo + ' ' + target);
    if (method === 'DELETE') delete store[target];
    else store[target] = Buffer.from(data.content, 'base64').toString();
    return answer(200, {});
  };
  return {files, writes, handler};
}

function device(notes, remote) {
  transport = remote.handler;
  notices.length = 0;
  const owner = Object.create(Scrinium.prototype);
  owner.settings = {published: {}, publishPending: []};
  owner.saveCleanSettings = async () => {};
  owner.publicationToken = () => 'test-token';
  owner.app = {vault: {getAbstractFileByPath: p => p in notes ? {path: p, extension: 'md'} : null,
    read: async f => notes[f.path]}};
  return owner;
}
const note = (properties, body = 'Primeiro parágrafo com [[Outra nota|um vínculo]].\n\n%% rascunho %%', padding = '\n\n' + 'Mais texto. '.repeat(30)) =>
  '---\n' + properties + '\n---\n\n' + body + padding + '\n';

test('true publishes to both sites with the metadata filled in', async () => {
  const notes = {'Escritos/Sobre o Céu.md': note('horologiarius: true\nportfolio: true')};
  const remote = github();
  await device(notes, remote).publishNote('Escritos/Sobre o Céu.md');
  const blogged = remote.files.horologiarius[blog + '/Notes/sobre-o-ceu.md'];
  assert.match(blogged, /^title: "Sobre o Céu"$/m);
  assert.match(blogged, /^description: "Primeiro parágrafo com um vínculo\."$/m);
  assert.match(blogged, /^pubDate: \d{4}-\d{2}-\d{2}$/m);
  assert.match(blogged, /^status: "published"$/m);
  assert.match(blogged, /^language: "pt-BR"$/m);
  assert.doesNotMatch(blogged, /rascunho|\[\[|^horologiarius:/m);
  assert.ok(remote.files.portfolio['src/content/publications/sobre-o-ceu.md']);
});

test('an edit updates, an unchanged note writes nothing, false removes', async () => {
  const notes = {'A.md': note('horologiarius: true\ntype: essay')};
  const remote = github();
  const owner = device(notes, remote);
  await owner.publishNote('A.md');
  await owner.publishNote('A.md');
  assert.equal(remote.writes.length, 1);
  notes['A.md'] = note('horologiarius: true\ntype: essay', 'Texto revisto.');
  await owner.publishNote('A.md');
  assert.match(remote.files.horologiarius[blog + '/Essays/a.md'], /^updatedDate: /m);
  notes['A.md'] = note('horologiarius: false\ntype: essay', 'Texto revisto.');
  await owner.publishNote('A.md');
  assert.deepEqual(Object.keys(remote.files.horologiarius), []);
  assert.deepEqual(owner.settings.published, {});
  assert.deepEqual(owner.settings.publishPending, []);
});

test('another device updates and removes what it did not publish itself', async () => {
  const notes = {'A.md': note('portfolio: true')};
  const remote = github();
  await device(notes, remote).publishNote('A.md');
  notes['A.md'] = note('portfolio: false');
  await device(notes, remote).publishNote('A.md');
  assert.deepEqual(Object.keys(remote.files.portfolio), []);
});

test('a text Scrinium did not publish is never replaced or removed', async () => {
  const existing = blog + '/Notes/Meu Texto.md';
  const remote = github({horologiarius: {[existing]: '---\ntitle: "Meu Texto"\n---\n\nFeito à mão.\n'}});
  const notes = {'Meu Texto.md': note('horologiarius: true')};
  await device(notes, remote).publishNote('Meu Texto.md');
  assert.match(notices.join(), /não publicou/);
  notes['Meu Texto.md'] = note('horologiarius: false');
  await device(notes, remote).publishNote('Meu Texto.md');
  assert.deepEqual(remote.writes, []);
});

test('a new type moves the file, and a renamed note keeps its publication', async () => {
  const notes = {'A.md': note('horologiarius: true')};
  const remote = github();
  const owner = device(notes, remote);
  await owner.publishNote('A.md');
  notes['A.md'] = note('horologiarius: true\ntype: Essay');
  await owner.publishNote('A.md');
  assert.deepEqual(Object.keys(remote.files.horologiarius), [blog + '/Essays/a.md']);
  notes['B.md'] = notes['A.md'];
  delete notes['A.md'];
  owner.settings.published['B.md'] = owner.settings.published['A.md'];
  delete owner.settings.published['A.md'];
  await owner.publishNote('B.md');
  assert.deepEqual(Object.keys(remote.files.horologiarius), [blog + '/Essays/b.md']);
});

test('notes without the property, private notes and local attachments are not sent', async () => {
  for (const text of ['Sem propriedades.', note('title: "x"'), note('portfolio: "true"'),
    note('portfolio: true\nprivate: true'), note('portfolio: true\nshare: true'), note('portfolio: true\nstatus: draft'),
    note('portfolio: true\norigin: readwise'), note('portfolio: true', '![[foto.png]]'), note('portfolio: true', '<script></script>')]) {
    const remote = github();
    await device({'A.md': text}, remote).publishNote('A.md');
    assert.deepEqual(remote.writes, [], text);
  }
});

test('a failure keeps the note to be tried again', async () => {
  const remote = github();
  const owner = device({'A.md': note('portfolio: true')}, remote);
  transport = async () => { throw Error('offline'); };
  await owner.publishNote('A.md');
  assert.deepEqual(owner.settings.publishPending, ['A.md']);
});

test('what the site build would refuse stays out', async () => {
  const remote = github();
  await device({'A.md': note('horologiarius: true', 'Curto.', '')}, remote).publishNote('A.md');
  assert.match(notices.join(), /300 caracteres/);
  assert.deepEqual(remote.writes, []);
  await device({'A.md': note('horologiarius: true', 'Ver [a outra](Pasta/Outra.md) e [o site](https://example.com).')}, remote).publishNote('A.md');
  const text = remote.files.horologiarius[blog + '/Notes/a.md'];
  assert.match(text, /^Ver a outra e \[o site\]\(https:\/\/example\.com\)\./m);
});
