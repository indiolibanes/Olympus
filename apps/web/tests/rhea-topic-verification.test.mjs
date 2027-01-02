import assert from 'node:assert/strict';
import test from 'node:test';
import { filenameReference } from '../src/rhea/library/forum-names.mjs';
import { groupTopicDocuments } from '../src/rhea/library/anime-enrichment.mjs';
import { intakeLetterBatches, planLetterRebuild } from '../src/rhea/library/letter-rebuild.mjs';
import { crossCheck } from '../src/rhea/library/infoanime-check.mjs';
import { chooseCandidate } from '../src/rhea/library/metadata-import.mjs';
import { organizationInput } from '../src/rhea/library/organization-contract.mjs';
import { repairTopicTitle } from '../src/rhea/library/forum-contract.mjs';
import { buildSeries } from '../src/rhea/cloud/series.mjs';
import { verifyRebuiltTopic } from '../src/rhea/library/topic-verification.mjs';

const reference = filenameReference(`## S

### Sample Story

[Alpha] Sample Story - 01 [BD].mkv
[Alpha] Sample Story - 02 [BD].mkv

### Sleepy Days

[Beta] Sleepy Days - 01.mkv
`);
const cover = (id, title) => ({ id, kind: 'cover', filename: '', caption: title });
const file = (id, filename, caption = filename) => ({ id, kind: 'document', filename, caption });
const good = [
  cover(1, 'Sample Story'),
  file(2, '[Alpha] Sample Story - 01 [BD].mkv'),
  file(3, 'Alpha_Sample_Story_-_02_BD.mkv', '[Alpha] Sample Story - 02 [BD].mkv'),
  cover(4, 'Sleepy Days'),
  file(5, '[Beta] Sleepy Days - 01.mkv'),
];
const check = posts => verifyRebuiltTopic({ letter: 'S', posts, reference });

test('accepts a topic with the Markdown names, episodes in order and every cover', () => {
  const result = check(good);
  assert.deepEqual(result.issues, { name: [], order: [], cover: [], repeated: [], letter: [] });
  assert.equal(result.ok, true);
  assert.equal(result.files, 3);
});

test('reports a flattened name that no caption corrects', () => {
  const posts = good.map(post => post.id === 3 ? { ...post, caption: '' } : post);
  const result = check(posts);
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.name, ['Alpha_Sample_Story_-_02_BD.mkv']);
});

test('only a flattened name missing from the list leaves the topic settled', () => {
  assert.equal(check(good.map(post => post.id === 3 ? { ...post, caption: '' } : post)).settled, false);
  const shorter = filenameReference(`## S

### Sample Story

[Alpha] Sample Story - 01 [BD].mkv

### Sleepy Days

[Beta] Sleepy Days - 01.mkv
`);
  const result = verifyRebuiltTopic({ letter: 'S', reference: shorter,
    posts: [...good.map(post => post.id === 3 ? { ...post, caption: '' } : post), cover(2.5, 'Sample Story -')] });
  assert.deepEqual(result.issues.name, ['Alpha_Sample_Story_-_02_BD.mkv']);
  assert.equal(result.ok, false);
  assert.equal(result.settled, true, JSON.stringify(result.issues));
});

test('reports episodes out of order and a work split by another', () => {
  const swapped = [good[0], { ...good[2], id: 2 }, { ...good[1], id: 3 }, good[3], good[4]];
  assert.deepEqual(check(swapped).issues.order, ['Sample Story']);
  const split = [good[0], good[1], good[3], { ...good[4], id: 3 }, { ...good[2], id: 6 }];
  assert.equal(check(split).ok, false);
});

test('reports a work without a cover, a file of another letter and an empty topic', () => {
  assert.deepEqual(check(good.filter(post => post.id !== 4)).issues.cover, ['Sleepy Days']);
  const foreign = check([...good, cover(6, 'Zed Unknown Thing'), file(7, '[Beta] Zed Unknown Thing - 01.mkv')]);
  assert.equal(foreign.ok, false);
  assert.equal(check([]).ok, false);
});

const seasons = filenameReference(`## S

### Sample Story

[Alpha] Sample Story - 01 [BD].mkv

#### OVA

[Alpha] Sample Story - OVA [BD].mkv

#### 2nd Season

[Alpha] Sample Story - 13 [BD].mkv
`);
const published = [
  cover(1, 'Sample Story'), file(2, '[Alpha] Sample Story - 01 [BD].mkv'),
  cover(3, 'Sample Story 2nd Season'), file(4, '[Alpha] Sample Story - 13 [BD].mkv'),
  cover(5, 'Sample Story: A Side Tale'), file(6, '[Alpha] Sample Story - OVA [BD].mkv'),
];
const checkSeasons = posts => verifyRebuiltTopic({ letter: 'S', posts, reference: seasons });

test('accepts seasons and specials under covers with titles of their own', () => {
  assert.deepEqual(checkSeasons(published).issues, { name: [], order: [], cover: [], repeated: [], letter: [] });
});

test('reports a season that starts without a cover, another work\'s cover and a repeated cover', () => {
  assert.equal(checkSeasons(published.filter(post => post.id !== 3)).issues.cover.length, 1);
  const wrong = checkSeasons(published.map(post => post.id === 1 ? cover(1, 'Solar World') : post));
  assert.equal(wrong.issues.cover.length, 1);
  const repeated = checkSeasons([...published, cover(7, 'Sample Story 2nd Season')]);
  assert.deepEqual(repeated.issues.repeated, ['sample story 2nd season']);
  assert.equal(repeated.ok, false);
});

test('counts every file that shares a cut name', () => {
  const cut = id => file(id, 'Alpha_Sample_Story.mkv', '');
  assert.equal(check([cover(1, 'Sample Story'), cut(2), cut(3)]).issues.name.length, 2);
});

test('uses the work title for a tagged cover and a flattened release', () => {
  const names = filenameReference('## K\n\n### Kite Harbor\n\n[Yarrow] Kite Harbor - 01 [BD].mkv');
  const posts = [cover(1, '[Yarrow] Kite Harbor'), file(2, 'Yarrow_Kite_Harbor_01_BD.mkv')];
  const plan = letter => planLetterRebuild({ letter, currentPosts: posts, intakeWorks: [], reference: names, complete: true });
  assert.deepEqual(plan('K').groups.map(group => [group.title, group.header?.id, group.posts.map(post => post.id)]),
    [['Kite Harbor', 1, [2]]]);
  assert.deepEqual(plan('Y').order, []);
  assert.deepEqual(plan('Y').excludeIds, [1, 2]);
});

test('separates a corroborated fansub tag from an explicit series title', () => {
  const posts = [file(1, '[Yarrow] Kite Harbor - 01.mkv', 'Series: [Yarrow] Kite Harbor'),
    file(2, '01.mkv', 'Series: [Yellow Harbor]')];
  const parsed = groupTopicDocuments(posts, undefined, { unordered: true });
  assert.deepEqual(parsed.groups.map(group => group.title), ['Kite Harbor', '[Yellow Harbor]']);
  assert.deepEqual(intakeLetterBatches(parsed.groups), [
    { letter: 'K', series: 1, files: 1 }, { letter: 'Y', series: 1, files: 1 },
  ]);
  assert.deepEqual(parsed.conflicts, []);
});

test('places a flattened special with its explicit season and leaves an untagged season open', async () => {
  const names = filenameReference('## K\n\n### Kite Harbor\n\n[Twin Lantern] Kite Harbor - 01 [BD].mkv');
  const parsed = groupTopicDocuments([
    file(1, 'Twin_Lantern_Kite_Harbor_S02_OVA_BD_1080p.mkv'),
    file(2, '[Twin Lantern] Kite Harbor Final [Special] [BD].mkv'),
  ], names, { unordered: true });
  assert.deepEqual(parsed.groups.map(({ title, season, edition, posts }) => [title, season, edition, posts[0].episode]), [
    ['Kite Harbor Final Special', undefined, 'Special', undefined], ['Kite Harbor S02 OVA', 2, 'OVA', undefined],
  ]);
  assert.equal(chooseCandidate(parsed.groups[1], [{ id: 1, format: 'SPECIAL', titles: ['Kite Harbor S02 OVA'] }]), undefined);
  const group = parsed.groups[1];
  const wrong = { id: 1, malId: 90, title: 'Kite Harbor OVA', fansubs: ['Twin Lantern'] };
  const right = { id: 2, malId: 91, title: 'Kite Harbor S02 OVA', fansubs: ['Twin Lantern'] };
  const queries = [];
  const checked = await crossCheck([group], new Map(), { reference: names,
    search: async title => { queries.push(title); return { state: 'works', works: [wrong, right] }; },
    work: async id => ({ state: 'work', work: id === 1 ? wrong : right }),
    lookupById: async id => ({ state: 'candidates', candidates: [{ id, format: 'OVA' }] }),
  });
  assert.ok(queries.includes(right.title));
  assert.equal(checked.results.get(group.key)?.candidate.id, 91);
});

test('accepts fresh repair versions only with both verified destination scopes in the plan', () => {
  const repair = { letter: 'K', sourceTopicId: 2, currentTopicId: 3, replacementTopicId: 4, backupTopicId: 5,
    repairOfTopicId: 6, repairAttempt: 101, beforeId: null, ids: [11], order: [11] };
  assert.equal(organizationInput('rebuildpreview', repair).repairAttempt, 101);
  assert.equal(organizationInput('rebuildpreview', { ...repair, backupTopicId: undefined }), null);
  assert.notEqual(repairTopicTitle('K', 6, 101), repairTopicTitle('K', 6, 102));
  assert.equal(repairTopicTitle('K', 6), 'Letter K [NEW] [REPAIR 6]');
});

test('finds the distinct OVA already published away from its cover in the organized catalog', () => {
  const tv = 'Kite Harbor Love Come Kan';
  const earlier = 'Kite Harbor Love Come Zoku: The earlier story';
  const ova = tv + ': The school festival';
  const sheet = (id, title, format) => ({ id, kind: 'cover', caption: `${title}\n\nFicha técnica · ${title}\n${format} · 2021` });
  const series = buildSeries([sheet(1, tv, 'Série de TV'),
    { id: 2, kind: 'file', name: '[Twin Lantern] Kite Harbor wa Love Comedy Kan - OVA [BD].mkv', size: 50 },
    { id: 3, kind: 'file', name: '[Twin Lantern] Kite Harbor Love Come Kan - 01 [BD].mkv', size: 60 },
    sheet(4, earlier, 'OVA'), sheet(5, ova, 'OVA')]);
  assert.deepEqual(series.map(item => [item.title, item.files.map(file => file.id)]), [[tv, [3]], [earlier, []], [ova, [2]]]);
});

test('moves a truncated OVA to its cover only with independent size evidence', () => {
  const title = 'The patient birds of Kite Harbor Kan';
  const name = 'Twin_Lantern_The_patient_birds_of_Kite_Harbor_Kan.mkv';
  const cover = { id: 1, kind: 'cover', caption: title + '\n\nFicha técnica · ' + title +
    '\nSérie de TV · 2020\nFansub: Twin Lantern' };
  const ova = { id: 3, kind: 'cover', caption: title + ': Festival [930 MB]\n\nFicha técnica · ' + title +
    ': Festival\nOVA · 2021 · 1 episódio' };
  const file = { id: 2, kind: 'file', name, size: 932_000_000, caption: '' };
  const locations = posts => buildSeries(posts).map(block => block.files.map(row => row.id));
  assert.deepEqual(locations([cover, file, ova]), [[], [2]]);
  assert.deepEqual(locations([cover, { ...file, size: 500_000_000 }, ova]), [[2], []]);
  assert.deepEqual(locations([cover, file, ova, { ...file, id: 4, name: name.replace('Twin_Lantern', '[Second] ') }]), [[2], [4]]);
  assert.deepEqual(locations([cover, { ...file, size: 500_000_000,
    caption: '[Twin Lantern] ' + title + ' - OVA [BD].mkv' }, ova]), [[], [2]]);
});
