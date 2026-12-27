import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSeries } from '../src/rhea/cloud/series.mjs';

const messages = entries => entries.map(([kind, text], index) => ({ id: index + 1, kind,
  caption: kind === 'cover' ? text : '', name: kind === 'file' ? text : 'photo.jpg', size: 1000 + index }));
const episodes = items => items.map(file => file.episode);
const layout = late => messages([
  ['cover', 'Paper Lantern'], ['file', '[Grp] Paper Lantern 02 [AAAA0002].mkv'],
  ['cover', 'Paper Lantern 2'], ['file', '[Other] Paper Lantern 2 01 [BBBB0001].mkv'],
  ...late.map(name => ['file', name]),
]);

test('late files of the first season leave the second season when they fill its gap', () => {
  const [first, second] = buildSeries(layout(['[Grp] Paper Lantern 01 [AAAA0001].mkv', '[Grp] Paper Lantern 03 [AAAA0003].mkv']));
  assert.deepEqual(episodes(first.files), [1, 2, 3]);
  assert.equal(second.files.length, 1);
});

test('a second season that omits its number stays when the first season already has the episode', () => {
  const [first, second] = buildSeries(layout(['[Grp] Paper Lantern 02 [CCCC0002].mkv']));
  assert.equal(first.files.length, 1);
  assert.equal(second.files.length, 2);
});
