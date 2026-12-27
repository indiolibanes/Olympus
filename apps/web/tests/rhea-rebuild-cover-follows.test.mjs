import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filenameReference } from '../src/rhea/library/forum-names.mjs';
import { planLetterRebuild } from '../src/rhea/library/letter-rebuild.mjs';

const reference = filenameReference([
  '## Animes', '### Aoi Monogatari', '- `[Alpha] Red Fox - 01 [BD]`', '- `[Alpha] Red Fox - 02 [BD]`',
  '### Hikari: GOLDENSKY STORY', '- `[Beta Beta] Goldensky Story - 01 [BD]`',
  '## Movies', '### Sample Studio', '- `[1991] Lembranças [BD] [AAAA1111]`',
].join('\n'));
let next = 0;
const GB = 1024 ** 3;
const cover = (title, size) => ({ id: ++next, kind: 'cover', caption: title + (size ? ' [' + size + ']' : ''),
  heading: title, ...(size && { declaredSize: size }) });
const document = (filename, gigabytes = 1) =>
  ({ id: ++next, kind: 'document', filename, caption: '', sizeBytes: Math.round(gigabytes * GB) });
const plan = (letter, posts) => planLetterRebuild({ letter, currentPosts: posts, intakeWorks: [], reference, complete: true });
const groups = result => result.groups.map(group => [group.title, group.posts.length]);

test('files named in another language stay under the cover whose declared size they add up to', () => {
  next = 0;
  const result = plan('O', [
    cover('Omoide', '3GB'), document('1991_Lembranças_BD_AAAA1111_part1.rar', 2), document('1991_Lembranças_BD_AAAA1111_part2.rar'),
    cover('Ookami', '2GB'), document('[Alpha] Red Fox - 01 [BD].mkv'), document('[Alpha] Red Fox - 02 [BD].mkv'),
  ]);
  assert.deepEqual(groups(result), [['Omoide', 2], ['Ookami', 2]]);
  assert.deepEqual(result.excludeIds, []);
});

test('files whose size says nothing about the cover are not adopted', () => {
  next = 0;
  const result = plan('O', [cover('Ookami', '40GB'), document('[Alpha] Red Fox - 01 [BD].mkv'), document('[Alpha] Red Fox - 02 [BD].mkv')]);
  assert.deepEqual(groups(result), [['Ookami', 0]]);
  assert.deepEqual(result.excludeIds, [2, 3]);
});

test('a long title word with the letter of the tab, carried by every file, keeps the work there', () => {
  next = 0;
  const result = plan('G', [cover('Hikari: GOLDENSKY STORY'), document('Beta_Beta_Goldensky_Story_01_BD.mkv')]);
  assert.deepEqual(groups(result), [['Hikari: GOLDENSKY STORY', 1]]);
  assert.deepEqual(result.excludeIds, []);
  assert.equal(result.checks.outOfLetter, 0);
});

test('a size written without decimals allows its own rounding, but no more than 5%', () => {
  const files = gigabytes => [cover('Ookami', '15GB'), document('[Alpha] Red Fox - 01 [BD].mkv', gigabytes / 2),
    document('[Alpha] Red Fox - 02 [BD].mkv', gigabytes / 2)];
  next = 0;
  assert.deepEqual(groups(plan('O', files(14.685))), [['Ookami', 2]]);
  next = 0;
  assert.deepEqual(groups(plan('O', files(13.5))), [['Ookami', 0]]);
});
