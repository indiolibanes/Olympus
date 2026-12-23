// Scriptorium block model: Markdown stays canonical, so the round trip must be exact.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.join(__dirname, '../web');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(publicDir, 'blocks.js'), 'utf8'), context);
const B = context.ScriniumBlocks;
const plain = value => JSON.parse(JSON.stringify(value));
const types = text => plain(B.parse(text).blocks.map(b => b.type));
const same = text => assert.equal(B.serialize(B.parse(text)), text, JSON.stringify(text));

// Known constructs.
const sample = '---\ntitle: X\n---\n\n# Olá\n\nTexto **forte** e [[Nota]].\nOutra linha\n\n- a\n- [ ] b\n  - c\n\n' +
  '> [!note] Dica\n> corpo\n\n```js\nx\n\n y\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\nfim';
assert.deepEqual(types(sample), ['meta', 'heading', 'paragraph', 'list', 'callout', 'code', 'table', 'hr', 'paragraph']);
same(sample);
assert.deepEqual(types('Título\n===\n\ncorpo'), ['heading', 'paragraph']);
assert.deepEqual(types('#hashtag não é título'), ['paragraph']);
assert.deepEqual(types('2024.'), ['paragraph'], 'an ordered marker needs content');
assert.deepEqual(types('```\nsem fechar\n\nainda código'), ['code'], 'an open fence runs to the end');
assert.deepEqual(types('| a | b |\n| - |'), ['paragraph'], 'a delimiter with another column count is not a table');
assert.deepEqual(types('> citação\n> continua\n\n> outra'), ['quote', 'quote']);
assert.equal(B.parse('---\nsem fim\ntexto').blocks[0].type, 'hr');

// Exact round trip, including blank runs, CRLF, tabs, BOM and missing final newline.
for (const text of ['', '\n', '\n\n\ntexto', 'a\r\nb\r\n\r\nc', '\uFEFF---\r\na: 1\r\n---\r\n\r\ncorpo\r\n', 'x\n\n\n\n', '\t- tab\n\t\t- fundo\n', '- [x] feito\n', '\n---\nnada\n---\n']) same(text);
const atoms = ['# t', '## u', 'texto', 'outra linha', '', '', '- i', '1. n', '  - fundo', '- [ ] t', '> q', '> [!tip] x', '```', '~~~py', '---', '***', '| a | b |', '| - | - |', '| 1 | 2 |', '    indent', '=== ', '#tag', '\t', '[[a]] e **b**'];
let seed = 7;
const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
for (let round = 0; round < 3000; round++) {
  const count = rnd(14);
  const eol = rnd(4) === 0 ? '\r\n' : '\n';
  let text = '';
  for (let i = 0; i < count; i++) text += atoms[rnd(atoms.length)] + (i === count - 1 && rnd(2) ? '' : eol);
  same(text);
}

// Reordering whole blocks keeps every block and the document shape.
const doc = B.parse('A\n\nB\n\nC\n');
const [a, b, c] = doc.blocks.map(x => x.raw);
assert.deepEqual([a, b, c], ['A', 'B', 'C']);
[doc.blocks[0].raw, doc.blocks[2].raw] = [doc.blocks[2].raw, doc.blocks[0].raw];
assert.equal(B.serialize(doc), 'C\n\nB\n\nA\n');

// Splitting an edited block; the last piece keeps the original separator.
const pieces = B.reparse('um\n\ndois', '\n\n');
assert.deepEqual(plain(pieces.map(p => [p.raw, p.sep])), [['um', '\n\n'], ['dois', '\n\n']]);
assert.equal(B.reparse('', '\n\n')[0].raw, '');

// Outline and links ignore code and properties.
const note = '# Um\n\n## Dois\n\n```\n# não é título\n[[ignorado]]\n```\n\nVeja [[Alvo#sec|apelido]], ![[img.png]], [x](Outra%20nota.md) e [web](https://a.b).\n`[[inline]]`';
assert.deepEqual(plain(B.headings(B.parse(note)).map(h => [h.level, h.text])), [[1, 'Um'], [2, 'Dois']]);
assert.deepEqual(plain(B.links(note).map(l => l.kind + ':' + l.target)), ['wiki:Alvo', 'embed:img.png', 'md:Outra nota']);
assert.deepEqual(plain(B.attachments(note)), [{name: 'img.png', kind: 'imagem'}]);

// Tasks toggle exactly one marker and nothing else.
assert.equal(B.toggleTask('- [ ] a\n- [x] b', 0), '- [x] a\n- [x] b');
assert.equal(B.toggleTask('- [ ] a\n- [x] b', 1), '- [ ] a\n- [ ] b');
assert.equal(B.toggleTask('- a', 0), '- a');
assert.deepEqual(plain(B.parseList('- [ ] a\n  - b\n1. c').map(i => [i.depth, i.task])), [[0, ' '], [1, null], [0, null]]);

// Toolbar and slash operations.
assert.deepEqual(plain(B.wrapSelection('um dois', 3, 7, '**')), {value: 'um **dois**', start: 5, end: 9});
assert.equal(B.wrapSelection('um **dois**', 5, 9, '**').value, 'um dois');
assert.equal(B.wrapSelection('um **dois**', 3, 11, '**').value, 'um dois');
assert.deepEqual(plain(B.setLinePrefix('abc\ndef', 5, 'h2')), {value: 'abc\n## def', caret: 8});
assert.equal(B.setLinePrefix('## def', 3, 'h2').value, 'def', 'the same prefix toggles off');
assert.equal(B.setLinePrefix('- [ ] def', 3, 'quote').value, '> def', 'another prefix replaces the old one');
assert.equal(B.template('table').text.split('\n').length, 3);

console.log('OK: modelo de blocos sem perdas, índice, links, tarefas e operações de texto');
