import assert from 'node:assert/strict';
import test from 'node:test';
import { fileIcon, fileKind, glyph, kindLabel, shortDate } from '../src/rhea/file-icons.mjs';

test('the kind follows the MIME type first and the extension second', () => {
  const kind = (mimeType, name = '') => fileKind({ mimeType, name });
  assert.equal(kind('application/vnd.google-apps.folder'), 'folder');
  assert.equal(kind('application/vnd.google-apps.shortcut'), 'shortcut');
  assert.equal(kind('application/vnd.google-apps.document'), 'doc');
  assert.equal(kind('image/png'), 'image');
  assert.equal(kind('video/x-matroska'), 'video');
  assert.equal(kind('audio/flac'), 'audio');
  assert.equal(kind('application/pdf'), 'pdf');
  assert.equal(kind('application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'doc');
  assert.equal(kind('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'sheet');
  assert.equal(kind('application/zip'), 'archive');
  assert.equal(kind('text/markdown'), 'text');
  assert.equal(kind('application/octet-stream', 'Relatório.PDF'), 'pdf');
  assert.equal(kind('application/octet-stream', 'sem-extensao'), 'other');
  assert.equal(fileKind(undefined), 'other');
});

test('every kind has a Portuguese label and dates stay short', () => {
  for (const kind of ['folder', 'image', 'video', 'audio', 'pdf', 'doc', 'sheet', 'slides', 'archive', 'text', 'code', 'shortcut', 'other']) {
    assert.ok(kindLabel(kind).length > 2, kind);
  }
  assert.equal(kindLabel('unknown'), 'Arquivo');
  assert.match(shortDate('2026-12-04T10:05:00Z'), /2026/);
  assert.equal(shortDate(undefined), '');
  assert.equal(shortDate('not a date'), '');
});

test('decorative icons retain namespace, attribute order, fallback and nesting', t => {
  const ns = 'http://www.w3.org/2000/svg';
  // Record only the DOM operations used by the builders. Browser checks cover serialization.
  function node(namespace, tag) {
    // Property writes join the same log so their serialized order is checked too.
    const attrs = [];
    return {
      namespace, tag, attrs, children: [],
      set className(value) { attrs.push(['class', value]); },
      dataset: new Proxy({}, { set: (_, key, value) => attrs.push(['data-' + key, value]) }),
      setAttribute(key, value) { attrs.push([key, value]); },
      append(child) { this.children.push(child); },
    };
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  globalThis.document = { createElement: tag => node(null, tag), createElementNS: node };
  const shape = element => [element.namespace, element.tag, element.attrs, element.children.map(shape)];
  const svg = (className, path) => [ns, 'svg', [
    ['viewBox', '0 0 24 24'], ['aria-hidden', 'true'], ['focusable', 'false'], ['class', className],
  ], [[ns, 'path', [['d', path]], []]]];
  assert.deepEqual(shape(glyph('unknown', '')), svg('', 'M7 3h7l5 5v13H7z M14 3v5h5'));
  assert.deepEqual(shape(fileIcon('folder')), [null, 'span',
    [['class', 'fx-icon'], ['data-kind', 'folder'], ['aria-hidden', 'true']], [svg('fx-glyph', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z')]]);
});
