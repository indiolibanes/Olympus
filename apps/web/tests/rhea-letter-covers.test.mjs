import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filenameReference, runsByUploadOrder } from '../src/rhea/library/forum-names.mjs';
import { planLetterRebuild } from '../src/rhea/library/letter-rebuild.mjs';
import { chooseCandidate } from '../src/rhea/library/metadata-import.mjs';
import { publicationPlan } from '../src/rhea/library/rebuild-publications.mjs';
import { verifyRebuiltTopic } from '../src/rhea/library/topic-verification.mjs';
import { captionWithReleaseName } from '../src/rhea/library/catalog-caption-contract.mjs';

const two = value => String(value).padStart(2, '0');
const episodes = (count, name) => Array.from({ length: count }, (_, index) => '- `' + name(two(index + 1), index) + '`');
const reference = filenameReference([
  '## Animes', '### Sample Story', '#### 1st Season', ...episodes(2, n => '[Alpha] Sample Story - ' + n + ' [BD]'),
  '#### OVA', '- `[Alpha] Sample Story - OVA [BD]`',
  '### Sample Series', '#### Sample Sea', '- `[Beta] Sample Sea - 01 [BD]`',
  '#### Special 1', '- `[SPECIAL]Sample Sea - The Very Long Night of the Harbor - GROUP - [A25H4]`',
  '### A Long Sample Title About a Flower We Saw That Day',
  ...episodes(3, n => '[Gamma]_A_Long_Sample_Title_About_a_Flower_We_Saw_That_Day_' + n + '_[BD-1080p]'),
].join('\n'));
let next = 0;
const cover = title => ({ id: ++next, kind: 'cover', caption: title + ' [1GB]', heading: title, declaredSize: '1GB' });
const document = (filename, caption = '') => ({ id: ++next, kind: 'document', filename, caption, sizeBytes: 1000 });
const cut = 'Gamma_A_Long_Sample_Title_About_a_Flower_We_Saw_That_Day.mkv';

test('a cover keeps the files under it when the Markdown names the work differently', () => {
  next = 0;
  const posts = [
    cover('Sample Story'), document('Alpha_Sample_Story_01_BD.mkv'), document('Alpha_Sample_Story_02_BD.mkv'),
    cover('Sample Story: A Quiet Afternoon'), document('Alpha_Sample_Story_OVA_BD.mkv'),
    cover('Sample Sea'), document('Beta_Sample_Sea_01_BD.mkv'),
  ];
  const plan = planLetterRebuild({ letter: 'S', currentPosts: posts, intakeWorks: [], reference, complete: true });
  assert.deepEqual(plan.order, [6, 7, 1, 2, 3, 4, 5]);
  assert.deepEqual(plan.groups.map(group => [group.title, group.header?.id, group.posts.length]),
    [['Sample Sea', 6, 1], ['Sample Story', 1, 2], ['Sample Story: A Quiet Afternoon', 4, 1]]);
});

test('reads a special whose tag was glued and whose release code was dropped', () => {
  const match = reference.match('SPECIALSample_Sea_The_Very_Long_Night_of_the_Harbor_GROUP.mkv');
  assert.equal(match.reason, 'exact');
  assert.equal(match.name, '[SPECIAL]Sample Sea - The Very Long Night of the Harbor - GROUP - [A25H4]');
});

test('captions files that repeat one name by the order they were sent in', () => {
  next = 0;
  const posts = [document(cut), document(cut), document(cut)];
  const [run] = runsByUploadOrder(posts, reference);
  assert.deepEqual(run.files.map(file => file.id), [1, 2, 3]);
  assert.match(run.files[2].name, /_03_/);
  // A missing file, or a caption that already says another place, leaves every one of them for a person.
  assert.deepEqual(runsByUploadOrder(posts.slice(1), reference), []);
  assert.deepEqual(runsByUploadOrder([{ ...posts[0], caption: run.files[1].name }, posts[1], posts[2]], reference), []);

  next = 0;
  const topic = [cover('A Long Sample Title About a Flower We Saw That Day'), document(cut), document(cut), document(cut)];
  const files = runsByUploadOrder(topic.slice(1), reference)[0].files;
  const plan = planLetterRebuild({ letter: 'A', currentPosts: topic, intakeWorks: [], reference, complete: true });
  const names = publicationPlan(plan, topic, new Map(), reference).filter(item => item.kind === 'name');
  assert.deepEqual(names.map(item => [item.id, item.text]), files.map(file => [file.id, file.name]));

  const captioned = topic.map((post, index) => index ?
    { ...post, caption: captionWithReleaseName(files[index - 1].name, '') } : post);
  assert.deepEqual(verifyRebuiltTopic({ letter: 'A', posts: captioned, reference }).issues.name, []);
  assert.ok(verifyRebuiltTopic({ letter: 'A', posts: topic, reference }).issues.name.length);
});

test('a one-off filed under films accepts the OVA entry of its own title', () => {
  const group = { title: 'Sample Egg', referenceSeries: 'Sample Egg', edition: 'Movie', film: true, posts: [{ id: 1 }] };
  const ova = { id: 1, titles: ['Tamago', 'Sample Egg'], format: 'OVA', episodes: 1 };
  assert.equal(chooseCandidate(group, [ova])?.id, 1);
  assert.equal(chooseCandidate(group, [{ ...ova, titles: ['Sample Egg Returns'] }]), undefined);
});

test('several numbered episodes never take the sheet of a film', () => {
  const group = { title: 'Sample World', posts: [{ id: 1, episode: 1 }, { id: 2, episode: 2 }] };
  assert.equal(chooseCandidate(group, [{ id: 1, titles: ['Sample World'], format: 'MOVIE', episodes: 1 }]), undefined);
});

test('only a recorded file or a vanished publication counts as lost by a rewrite', async () => {
  const { recordedAbsences } = await import('../src/rhea/library/letter-rebuild.mjs');
  const posts = [{ id: 1, kind: 'cover' }, { id: 2, kind: 'note' }, { id: 3, kind: 'document' }];
  assert.deepEqual(recordedAbsences([1, 2, 3, 4], posts), { lost: [3, 4], unused: [1, 2] });
});
