import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSeries } from '../src/rhea/cloud/series.mjs';

const MB = 1_000_000;
const layout = size => [
  ['cover', 'Paper Lantern [2GB]'], ['file', '[Grp] Paper Lantern 01 [AAAA0001].mkv', 1800 * MB],
  ['file', '[Grp] Paper Lantern SP1 [AAAA0002].mkv', 211 * MB],
  ['file', '[Grp] Paper Lantern SP2 [AAAA0003].mkv', 180 * MB],
  ['cover', 'Paper Lantern Mini Anime [' + size + ']'],
].map(([kind, text, bytes = 0], index) => ({ id: index + 1, kind, size: bytes,
  caption: kind === 'cover' ? text : '', name: kind === 'file' ? text : 'photo.jpg' }));

test('a cover of extras published below them takes the files that add up to its size', () => {
  const [show, extras] = buildSeries(layout('391MB'));
  assert.deepEqual(show.files.map(file => file.id), [2]);
  assert.deepEqual(extras.files.map(file => file.id), [3, 4]);
});

test('files stay where they are when the sizes do not add up', () => {
  const [show, extras] = buildSeries(layout('900MB'));
  assert.equal(show.files.length, 3);
  assert.equal(extras.files.length, 0);
});

test('two release groups without brackets in front of the title do not stop the match', () => {
  const messages = layout('391MB').map(message => ({ ...message,
    name: message.name.replace('[Grp] Paper Lantern SP', 'EmmidSubs_&_Other_Paper_Lantern_Especial_') }));
  const [show, extras] = buildSeries(messages);
  assert.equal(show.files.length, 1);
  assert.deepEqual(extras.files.map(file => file.id).sort(), [3, 4]);
});
