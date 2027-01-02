import assert from 'node:assert/strict';
import test from 'node:test';
import { alphabeticDestination, groupTopicDocuments, proposeAnimePreview } from '../src/rhea/library/anime-enrichment.mjs';
import { filenameReference, registerFansubs } from '../src/rhea/library/forum-names.mjs';
import { episodeCoverage, episodeCoverageLines } from '../src/rhea/library/episode-coverage.mjs';

const candidate = { titles: ['Re:Zero'], format: 'TV', year: 2026, episodes: 12, studios: ['Fixture studio'] };
const document = (id, filename, extra = {}) => ({ id, kind: 'document', filename, ...extra });

test('combines both topics but shows missing episodes for each fansub of a completed season', () => {
  const make = (fansub, ...numbers) => numbers.map(episode => ({ episode, filename: `[${fansub}] Example S01E${episode}.mkv` }));
  const current = { title: 'Example', season: 1, posts: make('First', 1, 1, 3) };
  const incoming = { title: 'Example', posts: [...make('first', 2), ...make('Second', 1, 2, 3, 4, 5)] };
  const candidate = { id: 1, provider: 'mal', status: 'finished_airing', format: 'TV', match: 'exact', episodes: 5 };
  const [combined] = episodeCoverage([current, incoming], { candidateFor: () => candidate });
  assert.deepEqual(combined.overall.gaps, []);
  assert.deepEqual(combined.releases.map(release => [release.name, release.count, release.gaps]),
    [['First', 3, [[4, 5]]], ['Second', 5, []]]);
  assert.match(episodeCoverageLines(combined).join('\n'), /First · Episódios faltantes: 04–05/);
});

test('checks only observed numbering for an airing or absolute-numbered season and ignores films and subtitles', () => {
  const group = { title: 'Example', season: 2, posts: [
    { episode: 25, filename: '[First] example.mkv' }, { episode: 27, filename: '[Second] example.mkv' },
    { episode: 26, filename: 'episode 26.ass' }, { episode: 25.5, filename: '[First] extra.mkv' },
  ] };
  const film = { ...group, film: true };
  const ova = { ...group, edition: 'OVA' };
  const candidate = { id: 3, provider: 'mal', status: 'currently_airing', format: 'TV', match: 'exact', episodes: 30 };
  const [airing, extra] = episodeCoverage([group, film, ova], { candidateFor: () => candidate });
  assert.equal(extra, undefined);
  assert.equal(airing.total, undefined);
  assert.deepEqual(airing.overall.gaps, [[26, 26]]);
  assert.deepEqual(airing.releases.map(release => release.gaps), [[[26, 27]], [[25, 26]]]);
  const [absolute] = episodeCoverage([group], { candidateFor: () => ({ ...candidate, status: 'finished_airing', episodes: 12 }) });
  assert.equal(absolute.total, undefined);
  assert.deepEqual(absolute.overall.gaps, [[26, 26]]);
});

test('treats gaps as possible when an unnumbered bundle could contain episodes', () => {
  const [coverage] = episodeCoverage([{ title: 'Example', posts: [
    { episode: 1 }, { episode: 3 }, { filename: 'complete-batch.zip' },
  ] }]);
  assert.equal(coverage.overall.unnumbered, 1);
  assert.match(episodeCoverageLines(coverage)[0], /Possíveis episódios faltantes: 02/);
});

test('uses recognizable Telegram names when a work is absent from the Markdown and reports unnamed files', async () => {
  const reference = filenameReference('## Animes\n### Other Work\n- `[Group] Other Work - 01 [1080p]`');
  const result = groupTopicDocuments([
    document(10, '[Group] Kestrel Circuit - 01 [1080p].mkv'),
    document(11, '[Group] Kestrel Circuit - 02 [1080p].mkv'),
    document(12, '[Group] Kaleidoscope Film [BD].mkv'),
    document(13, 'E01.mkv'),
  ], reference);
  const series = result.groups.find(item => item.title === 'Kestrel Circuit');
  assert.deepEqual(series.posts.map(post => post.episode), [1, 2]);
  assert.ok(series.posts.every(post => post.referenceReason === 'unmatched'));
  assert.ok(result.groups.some(item => item.title === 'Kaleidoscope Film'));
  assert.deepEqual(result.unassignedPosts, [{ id: 13, filename: 'E01.mkv' }]);
  const { importMetadata } = await import('../src/rhea/library/metadata-import.mjs');
  const imported = await importMetadata(result.groups, { sleep: async () => {}, lookup: async title => ({
    state: 'candidates', candidates: [{ id: title === 'Kestrel Circuit' ? 1 : 2, provider: 'mal', titles: [title] }],
  }) });
  assert.equal(imported.imported.size, 2);
});

test('groups a Fansub block and previews numeric order with a unique alphabetical topic', () => {
  const exactName = '[EA]Re_Zero-S04E03 [767AB765C].mkv';
  const posts = [document(5, '[EA]Re_Zero-S04E10.mkv'), document(7, exactName), document(9, 'Re_Zero-S04E02.mkv'),
    document(12, 'Re_Zero-S03E02.mkv'), document(13, 'Saffron_Signals-S04E02.mkv')];
  const { groups, unassigned } = groupTopicDocuments(posts.reverse());
  assert.equal(unassigned, 0);
  assert.equal(groups.length, 3);
  const group = groups.find(g => g.title === 'Re Zero' && g.season === 4);
  assert.deepEqual(group.posts.map(p => p.id), [5, 7, 9]);
  const plan = proposeAnimePreview(group, candidate, [{ id: 35, title: 'Letter R' }, { id: 36, title: 'R', closed: true }]);
  assert.equal(plan.destination, 'Letter R');
  assert.equal(plan.destinationTopicId, 35);
  assert.deepEqual(plan.sorted.map(p => p.episode), [2, 3, 10]);
  assert.equal(plan.sorted[1].filename, exactName);
  assert.equal(plan.caption[1].value, 'Re:Zero · T04E03 · 2026 · Fixture studio');
});

test('flags ambiguous filenames, albums, duplicate slots and incompatible provider results', () => {
  const { groups, unassigned } = groupTopicDocuments([document(1, 'Example-S04E03.mkv', { albumId: 'x' }),
    document(2, 'Other-S04E02.mkv', { albumId: 'x' }), document(3, 'Example-S04E03.mkv'), document(4, 'E01.mkv')]);
  assert.equal(unassigned, 1);
  const group = groups.find(g => g.title === 'Example');
  assert.equal(group.duplicate, true);
  assert.equal(group.albumReview, true);
  const plan = proposeAnimePreview(group, { ...candidate, episodes: 1, format: 'SPECIAL' }, [{ id: 8, title: 'R' }, { id: 190, title: 'Letter R' }]);
  assert.equal(plan.destination, undefined);
  assert.equal(plan.topicAmbiguous, true);
  assert.equal(plan.editionReview, true);
  assert.equal(plan.countMismatch, true);
  assert.equal(plan.caption[0].value, '');
});

test('uses an exact Markdown name or explicit block header without inventing episode numbers', () => {
  const reference = filenameReference('### Exact name\n- `untitled.mkv`');
  const { groups, unassigned } = groupTopicDocuments([
    { id: 1, kind: 'cover', caption: 'Series: Kestrel Circuit | Compilation' },
    document(2, 'Season archive.zip'), document(3, 'untitled.mkv'),
    { id: 4, kind: 'cover', caption: 'Decorative title' }, document(5, 'Unidentified.mkv'),
  ], reference);
  assert.equal(unassigned, 1);
  assert.deepEqual(groups.map(g => [g.title, g.missingEpisode]), [['Exact name', true], ['Kestrel Circuit', true]]);
  assert.equal(groups[1].posts[0].episode, undefined);
});

test('reads bare reference filenames, repairs known fansub prefixes and preserves separate K-On editions', () => {
  const reference = filenameReference(`# Animes
## K-On
### 2nd Season
#### Fixture release
[EA-Seitokai]K-On!!_-_27_Final_[1920x1080][BDRIP][h264][B4A48572]
### Movie
[Levantine Fansub] K-ON! Movie [BD] [AB2F6387]
## Kuzu no Honkai
[Infinite Fansub] Kuzu no Honkai - 01 [BD] [2C231160]
[See reference](https://example.com/files.mkv)
`);
  const kuzu = 'Infinite Fansub Kuzu no Honkai - 01 [BD] [2C231160].mkv';
  const { groups, unassigned } = groupTopicDocuments([
    document(1, 'Infinite Fansub Koi wa Ameagari no You ni - 01 [BD].mkv'),
    document(2, kuzu),
    document(3, '[EA-Seitokai]K-On!!_-_27_Final_[1920x1080][BDRIP][h264][B4A48572].mkv'),
    document(4, '[Levantine Fansub] K-ON! Movie [BD] [AB2F6387].mkv'),
    document(5, '[Other] K-ON! - 02 [BD].mkv'),
    document(6, '[Fixture] Kono Show - 01.mkv'),
  ], reference);
  assert.equal(reference.count, 3);
  assert.equal(unassigned, 0);
  assert.deepEqual(groups.map(group => [group.title, group.season, group.posts[0].episode]), [
    ['Koi wa Ameagari no You ni', undefined, 1], ['K-ON!', undefined, 2], ['K-On!!', 2, 27],
    ['K-ON! Movie', undefined, undefined], ['Kono Show', undefined, 1], ['Kuzu no Honkai', undefined, 1],
  ]);
  assert.equal(groups.at(-1).posts[0].filename, kuzu);
  assert.equal(groups.at(-1).posts[0].referenceName, '[Infinite Fansub] Kuzu no Honkai - 01 [BD] [2C231160].mkv');
  assert.equal(reference.match(kuzu.replace('Infinite Fansub', 'Infinite_Fansub')).reason, 'exact');
  assert.equal(reference.match('Different title [2C231160].mkv').reason, 'tag');
});

test('recognizes a known prefix with no Markdown and a declared prefix only when loaded', () => {
  const other = document(2, 'Another Team Kono Show - 01 [BD].mkv');
  const reference = filenameReference('## Kono Show\n[Another Team] Kono Show - 01 [BD]');
  assert.equal(groupTopicDocuments([other]).groups[0].title, 'Another Team Kono Show');
  assert.equal(groupTopicDocuments([other], reference).groups[0].title, 'Kono Show');
  assert.equal(groupTopicDocuments([document(3, 'Infinite Fansub Koi Title - 12.mkv')]).groups[0].title, 'Koi Title');
});

test('keeps a season heading at the same level under the last work in the reference', () => {
  const filename = '[Fixture] Fruits Basket 2nd Season - 01 [BD].mkv';
  const reference = filenameReference('## Fruits Basket\n### 1st Season\n## 2nd Season\n' + filename);
  const [group] = groupTopicDocuments([document(1, filename)], reference).groups;
  assert.deepEqual([group.title, group.season, group.posts[0].episode], ['Fruits Basket', 2, 1]);
});

test('excludes the fansub prefix and accepts Portuguese season markers without changing filenames', () => {
  const portuguese = '[Zeta Sub][WEB] nome_anime t04e03 [767AB765C].mkv';
  const { groups, unassigned } = groupTopicDocuments([
    document(41, portuguese), document(42, '[Alpha] nome_anime-S04E02.mkv'),
    document(43, '[Zeta Sub] nome_anime-T04E04-E05.mkv'),
  ]);
  assert.equal(unassigned, 1);
  assert.deepEqual(groups.map(g => [g.title, g.season]), [['nome anime', 4]]);
  const [group] = groups;
  const metadata = { ...candidate, titles: ['Nome Anime'] };
  const plan = proposeAnimePreview(group, metadata, [
    { id: 1, title: 'N' }, { id: 73, title: 'Letra N' }, { id: 14, title: 'Z' },
  ]);
  assert.equal(plan.letter, 'N');
  assert.equal(plan.destinationTopicId, 73);
  assert.deepEqual(plan.sorted.map(p => p.episode), [2, 3]);
  assert.equal(plan.sorted[1].filename, portuguese);
});

test('an unidentified topic never becomes a routing destination', () => {
  const { groups } = groupTopicDocuments([document(21, '[Team] Re_Zero T04E03.mkv')]);
  const plan = proposeAnimePreview(groups[0], candidate, [{ id: 1, title: 'R' }, { title: 'Letter R' }]);
  assert.equal(plan.letter, 'R');
  assert.equal(plan.destinationTopicId, undefined);
});

test('orders fansub episodes without season tags and totals known document sizes', () => {
  const name = episode => '[Fixture]_TARI_TARI_' + episode + '_[1280x720][A1B2C3D4].mkv';
  const { groups, unassigned } = groupTopicDocuments([
    document(9, name('10'), { sizeBytes: 4_294_967_296 }),
    document(8, name('02')),
    document(7, name('01v2'), { sizeBytes: 100 }),
    document(6, '[Fixture]_TARI_TARI_01-02.mkv'),
    document(5, '[Fixture]_TARI_TARI_1080.mkv'),
  ]);
  assert.equal(unassigned, 2);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].season, undefined);
  const plan = proposeAnimePreview(groups[0], { ...candidate, titles: ['TARI TARI'], episodes: 13 });
  assert.equal(plan.letter, 'T');
  assert.deepEqual(plan.sorted.map(item => item.episode), [1, 2, 10]);
  assert.equal(plan.sorted[0].filename, name('01v2'));
  assert.equal(plan.sizedCount, 2);
  assert.equal(plan.totalBytes, 4_294_967_396n);
});

test('resolves one open topic per group and refuses a destination matching the intake topic', () => {
  const local = { id: 35, title: 'Letter T' };
  const backup = { id: 35, title: 'Letra T' };
  assert.deepEqual(alphabeticDestination('T', [local], 1), { state: 'found', topic: local });
  assert.deepEqual(alphabeticDestination('T', [backup]), { state: 'found', topic: backup });
  assert.equal(alphabeticDestination('T', [local], 35).state, 'source');
  assert.equal(alphabeticDestination('T', [local, { ...backup, id: 80 }]).state, 'ambiguous');
  assert.equal(alphabeticDestination('T', [{ ...local, closed: true }, { id: 1, title: 'T' }]).state, 'closed');
});

test('uses the suffix in Letter T and supports literal quotes without matching other topics', () => {
  const topics = [{ id: 12, title: 'Letter L' }, { id: 13, title: 'Letter T' },
    { id: 14, title: 'Letter TX' }, { id: 15, title: 'Letter "T' }];
  assert.equal(alphabeticDestination('T', topics).topic.id, 13);
  assert.equal(alphabeticDestination('L', topics).topic.id, 12);
  assert.equal(alphabeticDestination('T', [{ id: 13, title: '  LETTER   “T”  ' }]).topic.id, 13);
  assert.equal(alphabeticDestination('R', [{ id: 14, title: 'Letter "R"' }]).topic.id, 14);
});

test('Letter T resolves in both authorized groups when Letter L coexists and reports closed or hidden topics apart', () => {
  const local = [{ id: 20, title: 'Letter L' }, { id: 21, title: 'Letter T' }, { id: 22, title: 'Requests' }];
  const backup = [{ id: 7, title: 'Letter L' }, { id: 8, title: 'Letra "T"' }];
  assert.equal(alphabeticDestination('T', local, 22).topic.id, 21);
  assert.equal(alphabeticDestination('T', backup).topic.id, 8);
  assert.equal(alphabeticDestination('L', local, 22).topic.id, 20);
  assert.equal(alphabeticDestination('T', [{ id: 21, title: 'Letter T', closed: true }, ...local.slice(0, 1)]).state, 'closed');
  assert.equal(alphabeticDestination('T', [{ id: 21, title: 'Letter T', hidden: true }]).state, 'missing');
  assert.equal(alphabeticDestination('T', [{ id: 21, title: 'Letter T', closed: true }, { id: 30, title: 'T' }]).topic.id, 30);
  assert.equal(alphabeticDestination('T', [{ id: 21, title: 'Letter T', closed: true }, { id: 30, title: 'T' }, { id: 31, title: 'Letter T' }]).state, 'ambiguous');
});

test('joins a file the Markdown does not list to the listed work its siblings name the same way', () => {
  const reference = filenameReference('### Sample Story!!!\n- `[Alpha] Sample Story!! 01`\n- `[Alpha] Sample Story!! 03`');
  const posts = ['Alpha_Sample_Story!!_01.mkv', 'Alpha_Sample_Story!!_03.mkv', 'Beta_Sample_Story!!_02_BD_1080p.mkv']
    .map((filename, index) => ({ id: index + 2, kind: 'document', filename }));
  const beta = filenameReference('### Another\n- `[Beta] Another 01`\n### Sample Story!!!\n- `[Alpha] Sample Story!! 01`\n- `[Alpha] Sample Story!! 03`');
  const [work, ...others] = groupTopicDocuments(posts, beta).groups;
  assert.deepEqual(others, []);
  assert.deepEqual(work.posts.map(post => post.episode).sort(), [1, 2, 3]);
  // A different number of marks is a different season and stays apart.
  const seasons = groupTopicDocuments([{ id: 2, kind: 'document', filename: 'Alpha_Sample_Story!!_01.mkv' },
    { id: 3, kind: 'document', filename: '[Delta] Sample Story! - 02.mkv' }], reference).groups;
  assert.equal(seasons.length, 2);
});

test('reads a studio short name and a glued capitalised tag as the fansub', () => {
  registerFansubs(['Lumen Studio']);
  const title = (filename, reference) =>
    groupTopicDocuments([{ id: 2, kind: 'document', filename }], reference).groups[0]?.title;
  assert.equal(title('Lumen_Kaito_no_Sora_01_BD_1080p.mkv'), 'Kaito no Sora');
  assert.equal(title('Lumen_Shibai_01_BD_1080p.mkv'), 'Lumen Shibai');
  assert.equal(title('Lumen_no_Kuni_01_BD_1080p.mkv'), 'Lumen no Kuni');
  const reference = filenameReference('### Listed\n- `[QX] Listed 01`\n- `[Gamma] Gamma Story 01`');
  assert.equal(title('QXKaito_no_Sora_01_BD_1080p.mkv', reference), 'Kaito no Sora');
  assert.equal(title('GammaKaito_no_Sora_01_BD_1080p.mkv', reference), 'GammaKaito no Sora');
});

test('a film announced by "Gekijouban" is filed under the name that follows', async () => {
  const { forumTitleLetter } = await import('../src/rhea/library/anime-enrichment.mjs');
  assert.equal(forumTitleLetter('Gekijouban Karakai Example'), 'K');
  assert.equal(forumTitleLetter('Gekijou-ban: Yuru Example'), 'Y');
  assert.equal(forumTitleLetter('Gekijouban'), 'G');
  assert.equal(forumTitleLetter('Gintama Example'), 'G');
});

test('reads release name shapes that used to leave files outside every work', () => {
  const reference = filenameReference(['## Animes', '### Long Running Comedy', '#### 1st Season',
    '- `[Group] Long Running Comedy Of The Student Council - 01 [BD][1080p].mkv`',
    '- `[Group] Long Running Comedy Of The Student Council - 03 [BD][1080p].mkv`',
    '## Movies', '- `[Other] Quiet Film [BD 1080p FLAC][4FA234F0]`'].join('\n'));
  const names = [
    '[Group] Made Up Hero S2 - 01.mkv',
    '[Group] Made Up Sequel-san 2 - 06 [60329601].mkv',
    'Group_Made_Up_Blades_12_FINAL_BDRIP_H264+AAC_741C94FB.mkv',
    '[AB]Made_Up_Romance_17_V2_[1280x720][h264][E325CC6E].mkv',
    'OtherSubs_ _Xy_T02_E01_Made_Up_Neighbor_2_BD_1080p.mkv',
    'Group_Long_Running_Comedy_Of_The_Student_Council.mkv',
    'Other_Quiet_Film_BD_1080p_FLAC4FA234F0_part1.rar',
    'XySubs_&_Zz_T02_E10v2_Made_Up_Neighbor_2_BD_1080p.mkv',
  ];
  const grouped = groupTopicDocuments(names.map((filename, index) => ({ id: index + 1, kind: 'document', filename })),
    reference, { unordered: true });
  assert.deepEqual(grouped.unassignedPosts, []);
  const found = new Map(grouped.groups.flatMap(group => group.posts.map(post =>
    [post.filename, [group.title, post.season, post.episode]])));
  assert.deepEqual(names.map(name => found.get(name)), [
    ['Made Up Hero', 2, 1],
    ['Made Up Sequel-san 2', undefined, 6],
    ['Made Up Blades', undefined, 12],
    ['Made Up Romance', undefined, 17],
    ['Made Up Neighbor', 2, 1],
    ['Long Running Comedy', undefined, undefined],
    ['Quiet Film', undefined, undefined],
    ['Made Up Neighbor', 2, 10],
  ]);
});

test('files an unlisted archive under the work its fansub note announces', () => {
  const reference = filenameReference('## Movies\n- `[Other] Translated Name [BD 1080p][4FA234F0]`');
  const cover = { id: 1, kind: 'cover', caption: 'Made Up Film [1GB]', heading: 'Made Up Film', declaredSize: '1GB' };
  const note = { id: 2, kind: 'note', replyToId: 1, caption: 'Other Fansub [1GB]', heading: 'Other Fansub' };
  const file = { id: 3, kind: 'document', filename: 'Other_Nome_Traduzido_BD_1080p_part1.rar' };
  const titles = posts => groupTopicDocuments(posts, reference, { unordered: true }).groups.map(group => group.title);
  assert.deepEqual(titles([cover, note, file]), ['Made Up Film']);
  assert.notDeepEqual(titles([cover, { ...note, replyToId: undefined }, file]), ['Made Up Film']);
  assert.notDeepEqual(titles([cover, note, { ...file, filename: 'Someone_Nome_Traduzido_BD_1080p_part1.rar' }]), ['Made Up Film']);
});

test('an unlisted episode of an underscore release stays with its hyphenated work and album', async () => {
  const { recognizeUnorderedTopic } = await import('../src/rhea/library/unordered-recognition.mjs');
  const reference = filenameReference(['## Animes', '### Made Up Nei-ghbor', '#### 2nd Season',
    '- `[XySubs] T02 E01 - Made Up Nei-ghbor 2 [BD 1080p]`', '- `[XySubs] T02 E03 - Made Up Nei-ghbor 2 [BD 1080p]`'].join('\n'));
  const posts = [1, 2, 3].map(episode => ({ id: episode, kind: 'document', albumId: '1',
    filename: 'XySubs_T02_E0' + episode + '_Made_Up_Nei_ghbor_2_BD_1080p.mkv' }));
  const result = recognizeUnorderedTopic(posts, reference);
  assert.deepEqual(result.unassignedPosts, []);
  assert.deepEqual(result.groups.map(group => group.posts.map(post => post.episode)), [[1, 2, 3]]);
});
