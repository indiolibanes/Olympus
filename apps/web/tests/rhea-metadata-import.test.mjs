import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isEarlierSeason, chooseCandidate, importMetadata, looseTitle } from '../src/rhea/library/metadata-import.mjs';

test('looks up a distinctive subtitle if a long MAL search misses it', async () => {
  const title = 'Kobayashi-san Chi no Maidragon: Valentine, Soshite Onsen! (Amari Kitai Shinaide Kudasai)';
  const group = { key: 'special', title, posts: [] };
  const expected = { provider: 'mal', id: 100, titles: [title], format: 'SPECIAL' };
  const queries = [];
  const result = await importMetadata([group], { sleep: async () => {}, lookup: async query => {
    queries.push(query);
    return { state: 'candidates', candidates: query === title ? [] : [expected] };
  } });
  assert.equal(result.imported.get('special')?.id, 100);
  assert.deepEqual(queries, [title, 'Valentine, Soshite Onsen!']);
});

// Synthetic MyAnimeList-shaped entries; ids and numbers are fixtures, not provider data.
const tv = (id, titles, year, episodes = 12, format = 'TV') => ({ id, provider: 'mal', titles, year, episodes, format });
const work = (title, extra = {}) => ({ key: JSON.stringify([title.toLowerCase(), extra.season ?? null]), title,
  posts: (extra.episodes ?? [1, 2]).map((episode, i) => ({ id: 100 + i, episode })), ...extra });

test('compares titles by letters and digits only', () => {
  assert.equal(looseTitle('K-On!!'), looseTitle('k on'));
  assert.equal(looseTitle('Kaguya-sama wa Kokurasetai?'), 'kaguya sama wa kokurasetai');
});

test('finds the entry for punctuation, written seasons and roman numerals without asking', () => {
  assert.equal(chooseCandidate(work('K-ON!'), [tv(1, ['K-On!'], 2009, 13)]).id, 1);
  const kusuriya = [tv(10, ['Kusuriya no Hitorigoto', 'The Apothecary Diaries'], 2023, 24),
    tv(11, ['Kusuriya no Hitorigoto 2nd Season'], 2025, 24)];
  assert.equal(chooseCandidate(work('Kusuriya no Hitorigoto', { episodes: [19] }), kusuriya).id, 10);
  const second = chooseCandidate(work('Kusuriya no Hitorigoto', { season: 2, referenceSeries: 'Kusuriya no Hitorigoto' }), kusuriya);
  assert.equal(second.id, 11);
  assert.equal(chooseCandidate(work('Kimetsu no Yaiba', { season: 3 }), [tv(20, ['Kimetsu no Yaiba'], 2019, 26),
    tv(21, ['Kimetsu no Yaiba Season 3'], 2023, 11)]).id, 21);
  assert.equal(chooseCandidate(work('Kingdom', { season: 2 }), [tv(30, ['Kingdom'], 2012, 38), tv(31, ['Kingdom II'], 2013, 39)]).id, 31);
});

test('a later season numbered from the first season still fits its entry', () => {
  const entries = [tv(10, ['Kusuriya no Hitorigoto'], 2023, 24), tv(11, ['Kusuriya no Hitorigoto 2nd Season'], 2025, 24)];
  const absolute = work('Kusuriya no Hitorigoto', { season: 2, episodes: [25, 26, 48] });
  assert.equal(chooseCandidate(absolute, entries).id, 11);
  assert.equal(chooseCandidate(work('Kusuriya no Hitorigoto', { episodes: [30] }), [tv(10, ['Kusuriya no Hitorigoto'], 2023, 24)]), undefined);
});

test('subtitled entries: the first season by release year, later seasons by their position', () => {
  const entries = [tv(40, ['Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen'], 2019),
    tv(41, ['Kaguya-sama wa Kokurasetai? Tensai-tachi no Renai Zunousen'], 2020),
    tv(42, ['Kaguya-sama wa Kokurasetai: Ultra Romantic'], 2022, 13),
    tv(43, ['Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai'], 2022, 4, 'MOVIE')];
  const first = chooseCandidate(work('Kaguya-sama wa Kokurasetai'), entries);
  assert.deepEqual([first.id, first.match], [40, 'subtitle']);
  const third = chooseCandidate(work('Kaguya-sama wa Kokurasetai', { season: 3 }), entries);
  assert.deepEqual([third.id, third.match], [42, 'sequence']);
  const movie = chooseCandidate(work('Kaguya-sama wa Kokurasetai', { edition: 'Movie', episodes: [] }), entries);
  assert.equal(movie.id, 43);
});

test('two equally good entries stay for review instead of being guessed', () => {
  assert.equal(chooseCandidate(work('Kanon'), [tv(50, ['Kanon'], 2002, 13), tv(51, ['Kanon'], 2006, 24)]), undefined);
});

test('imports every work, retries a refusal burst and continues after a failure', async () => {
  const groups = ['Kanade Sky', 'Kotone Field', 'Kumo Station', 'Kestrel Circuit', 'Kyrie Note'].map(title => work(title));
  const answers = {
    'Kanade Sky': [{ state: 'candidates', candidates: [tv(1, ['Kanade Sky'], 2020)] }],
    // MyAnimeList answers a burst with 403: the same work is tried again after a pause.
    'Kotone Field': [{ state: 'provider_refused' }, { state: 'provider_refused' }, { state: 'candidates', candidates: [tv(2, ['Kotone Field'], 2021)] }],
    'Kumo Station': [{ state: 'invalid_title' }],
    'Kestrel Circuit': [{ state: 'provider_timeout' }, { state: 'provider_timeout' }, { state: 'provider_timeout' }, { state: 'provider_timeout' }],
    'Kyrie Note': [{ state: 'candidates', candidates: [tv(5, ['Kyrie Note'], 2022)] }],
  };
  const sleeps = [];
  const result = await importMetadata(groups, { lookup: async title => answers[title].shift(), sleep: async ms => { sleeps.push(ms); } });
  assert.deepEqual([...result.imported.values()].map(candidate => candidate.id), [1, 2, 5]);
  assert.deepEqual(result.unresolved.map(item => [item.group.title, item.reason]),
    [['Kumo Station', 'invalid_title'], ['Kestrel Circuit', 'provider_timeout']]);
  assert.equal(result.fatal, undefined);
  assert.equal(result.requests, 10);
  assert.ok(sleeps.filter(ms => ms === 400).length >= 4, 'requests are paced');
});

test('a refused credential ends the run once instead of failing work by work', async () => {
  let calls = 0;
  const groups = Array.from({ length: 29 }, (_, i) => work('Kestrel ' + i));
  const result = await importMetadata(groups, { lookup: async () => { calls++; return { state: 'credential_refused' }; },
    sleep: async () => {} });
  assert.equal(calls, 1);
  assert.equal(result.fatal.state, 'credential_refused');
  assert.equal(result.imported.size, 0);
});

test('29 works resolve with one request per distinct title and the cache is reused', async () => {
  const titles = Array.from({ length: 29 }, (_, i) => 'Kestrel ' + String.fromCharCode(65 + i % 26) + i);
  const groups = titles.map(title => work(title));
  const seen = [];
  const lookup = async title => { seen.push(title); return { state: 'candidates', candidates: [tv(seen.length, [title], 2020)] }; };
  const remembered = new Map();
  const first = await importMetadata(groups, { lookup, sleep: async () => {}, remember: (query, candidate) => remembered.set(query, [candidate]) });
  assert.equal(first.imported.size, 29);
  assert.equal(seen.length, 29);
  const second = await importMetadata(groups, { lookup, sleep: async () => {}, cached: query => remembered.get(query) });
  assert.equal(second.imported.size, 29);
  assert.equal(seen.length, 29, 'a second run makes no provider request');
});

test('a Markdown section title, OVAs, films and spin-offs find their own entries', async () => {
  const { filenameReference } = await import('../src/rhea/library/forum-names.mjs');
  const { groupTopicDocuments } = await import('../src/rhea/library/anime-enrichment.mjs');
  const { metadataQuery } = await import('../src/rhea/library/metadata-import.mjs');
  // Same heading layout as the operator's reference: ## Animes / ### Work / #### Season or edition / ##### Fansub.
  const reference = filenameReference(`## Animes

### Kaguya-sama wa Kokurasetai

#### 2nd Season — Kaguya-sama wa Kokurasetai?: Tensaitachi no Renai Zunousen

##### Boteco

- \`[Boteco] Kaguya-sama wa Kokurasetai 2nd - 01 [BD][1080p] [11111111]\`

#### OVA 1

- \`[Boteco] Kaguya-sama wa Kokurasetai - Ultra Romantic - Esp 01 [WEB][1080p][AAC] [22222222]\`

#### OVA 2

- \`[Boteco] Kaguya-sama wa Kokurasetai Tensai-tachi no Renai Zunosen 2nd - OVA [DVD][720p] [33333333]\`

#### OVA — Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai

- \`[WF] Kaguya-sama wa Kokurasetai꞉ First Kiss wa Owaranai - 01 [BD 1080p][44444444]\`
- \`[WF] Kaguya-sama wa Kokurasetai꞉ First Kiss wa Owaranai - 02 [BD 1080p][55555555]\`

### Kono Subarashii Sekai ni Shukufuku wo!

#### Spin off — Kono Subarashii Sekai ni Bakuen wo!

- \`[EA]Kono_Subarashii_Sekai_ni_Bakuen_wo!_01_[1920x1080][66666666]\`
`);
  const flat = name => name.replace(/[\[\]()!:꞉?&]/gu, '').replace(/\s+-\s+/gu, '_').replace(/\s+/gu, '_') + '.mkv';
  const names = [...reference.count ? [
    '[Boteco] Kaguya-sama wa Kokurasetai 2nd - 01 [BD][1080p] [11111111]',
    '[Boteco] Kaguya-sama wa Kokurasetai - Ultra Romantic - Esp 01 [WEB][1080p][AAC] [22222222]',
    '[Boteco] Kaguya-sama wa Kokurasetai Tensai-tachi no Renai Zunosen 2nd - OVA [DVD][720p] [33333333]',
    '[WF] Kaguya-sama wa Kokurasetai꞉ First Kiss wa Owaranai - 01 [BD 1080p][44444444]',
    '[WF] Kaguya-sama wa Kokurasetai꞉ First Kiss wa Owaranai - 02 [BD 1080p][55555555]',
    '[EA]Kono_Subarashii_Sekai_ni_Bakuen_wo!_01_[1920x1080][66666666]',
  ] : []];
  const { groups, unassigned } = groupTopicDocuments(names.map((name, i) => ({ id: i + 1, kind: 'document', filename: flat(name) })), reference);
  assert.equal(unassigned, 0);
  assert.equal(groups.length, 5);
  const byEdition = new Map(groups.map(group => [group.edition ?? 'season ' + group.season, group]));
  assert.equal(metadataQuery(byEdition.get('season 2')), 'Kaguya-sama wa Kokurasetai?: Tensaitachi no Renai Zunousen');
  assert.equal(metadataQuery(byEdition.get('OVA 2')), 'Kaguya-sama wa Kokurasetai OVA');
  assert.equal(byEdition.get('OVA').posts.length, 2);
  const entries = [tv(1, ['Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen'], 2019),
    tv(2, ['Kaguya-sama wa Kokurasetai? Tensai-tachi no Renai Zunousen'], 2020),
    tv(3, ['Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen OVA'], 2019, 1, 'OVA'),
    tv(4, ['Kaguya-sama wa Kokurasetai? Tensai-tachi no Renai Zunousen OVA'], 2021, 1, 'OVA'),
    tv(5, ['Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai'], 2022, 1, 'MOVIE'),
    tv(6, ['Kono Subarashii Sekai ni Bakuen wo!'], 2023, 12)];
  assert.equal(chooseCandidate(byEdition.get('season 2'), entries).id, 2);
  assert.equal(chooseCandidate(byEdition.get('OVA 1'), entries).id, 3);
  assert.equal(chooseCandidate(byEdition.get('OVA 2'), entries).id, 4);
  assert.equal(chooseCandidate(byEdition.get('OVA'), entries).id, 5, 'a film split in parts still matches its entry');
  assert.equal(chooseCandidate(byEdition.get('Spin off'), entries).id, 6);
});

test('an unknown fansub tag before the title never becomes part of the work', async () => {
  const { groupTopicDocuments } = await import('../src/rhea/library/anime-enrichment.mjs');
  const { groups } = groupTopicDocuments([
    { id: 1, kind: 'document', filename: 'ottofansub_Koori_Zokusei_Danshi_to_Cool_na_Douryou_Joshi_01_1080p_ABCDEF12.mkv' },
    { id: 2, kind: 'document', filename: '[ottofansub] Koori Zokusei Danshi to Cool na Douryou Joshi - 02 [1080p].mkv' },
  ]);
  assert.deepEqual(groups.map(group => [group.title, group.posts.length]), [['Koori Zokusei Danshi to Cool na Douryou Joshi', 2]]);
});

test('matches a hyphenated provider title to the same series and checks the episode count', () => {
  const group = { title: 'Tenkousaki no Seiso Karen na Bishoujo', posts: [{ episode: 12 }] };
  const title = 'Tenkou-saki no Seiso Karen na Bishoujo';
  const candidate = tv(56735, [title], 2026, 12);
  assert.equal(chooseCandidate(group, [candidate]).id, 56735);
  assert.equal(chooseCandidate(group, [{ ...candidate, episodes: 6 }]), undefined);
});

test('a season split in two entries, translated names and local film titles find their entry', async () => {
  const entry = (id, title, format, episodes, year) => ({ id, titles: [title], format, episodes, year });
  const catalog = [entry(1, 'Ordinary Story', 'TV', 25, 2016), entry(2, 'Ordinary Story 2nd Season', 'TV', 13, 2020),
    entry(3, 'Ordinary Story 2nd Season Part 2', 'TV', 12, 2021), entry(4, 'Ordinary Break Time', 'SPECIAL', 11, 2016),
    entry(5, 'Ordinary Break Time 2nd Season', 'SPECIAL', 25, 2020), entry(6, 'Quiet Pilot', 'MOVIE', 1, 1992)];
  const posts = count => Array.from({ length: count }, (_, index) => ({ episode: index + 1 }));
  const groups = [
    { key: 's2', title: 'Ordinary Story', referenceSeries: 'Ordinary Story', season: 2, posts: posts(25) },
    { key: 'ova', title: 'Ordinary Break Time', referenceSeries: 'Ordinary Story', edition: 'OVA 3',
      referenceTitle: 'Ordinary Kyuukei Jikan (Break Time)', posts: posts(11) },
    { key: 'ova2', title: 'Ordinary Break Time 2nd', referenceSeries: 'Ordinary Story', edition: 'OVA 3', posts: posts(4) },
    { key: 'film', title: 'Quiet Pilot - O Último Voo', referenceSeries: 'Quiet Pilot - O Último Voo', film: true, edition: 'Movie', posts: [{}] },
  ];
  const { imported } = await importMetadata(groups, { sleep: async () => {}, lookup: async query => ({ state: 'candidates',
    candidates: catalog.filter(item => item.titles[0].startsWith(query.split(' ').slice(0, 2).join(' '))) }) });
  assert.deepEqual([...imported].map(([key, item]) => [key, item.id]), [['s2', 2], ['ova', 4], ['ova2', 5], ['film', 6]]);
  assert.ok(isEarlierSeason(groups[0], catalog[0]));
  assert.ok(!isEarlierSeason(groups[0], catalog[1]));
});

test('a disc extra counted as an episode does not hand the season to its sequel', () => {
  const entry = (id, title, episodes, year) => ({ id, titles: [title], format: 'TV', episodes, year });
  const found = [entry(1, 'Ordinary', 23, 2007), entry(2, 'Ordinary: After Story', 24, 2008)];
  const posts = count => Array.from({ length: count }, (_, index) => ({ episode: index + 1 }));
  assert.equal(chooseCandidate({ title: 'Ordinary', referenceSeries: 'Ordinary', season: 1, posts: posts(24) }, found).id, 1);
  assert.equal(chooseCandidate({ title: 'Ordinary', referenceSeries: 'Ordinary', season: 2, posts: posts(25) }, found).id, 2);
});

test('a series the search spells apart is found, never filed under its specials', async () => {
  const entry = (id, title, format, episodes) => ({ id, titles: [title], format, episodes, year: 2014 });
  const specials = entry(1, 'Ordinary Kawai-sou Specials', 'SPECIAL', 14);
  const first = entry(2, 'Ordinary Kawai-sou: Hajimete no', 'SPECIAL', 1);
  const series = entry(3, 'Ordinary Kawai-sou', 'TV', 12);
  const posts = [{ episode: 1 }, { episode: 2 }];
  assert.equal(chooseCandidate({ title: 'Ordinary Kawaisou', posts }, [specials]), undefined);
  const asked = [];
  const { imported } = await importMetadata([
    { key: 'tv', title: 'Ordinary Kawaisou', referenceSeries: 'Ordinary Kawaisou', posts },
    { key: 'ova', title: 'Ordinary Kawaisou - Hajimete no v2', referenceSeries: 'Ordinary Kawaisou', edition: 'OVA', posts: [{}] },
  ], { sleep: async () => {}, lookup: async query => {
    asked.push(query);
    return { state: 'candidates', candidates: query === 'Ordinary Kawaisou' ? [specials, first] :
      query === 'Ordinary Kawai-sou' ? [specials, series, first] : [] };
  } });
  assert.deepEqual([...imported].map(([key, item]) => [key, item.id]), [['tv', 3], ['ova', 2]]);
  assert.ok(asked.includes('Ordinary Kawai-sou'));
});

test('a later season or an extra unknown under its query is read from the plain series', async () => {
  const entry = (id, title, format, episodes, year) => ({ id, titles: [title], format, episodes, year });
  const catalog = [entry(1, 'Ordinary', 'TV', 23, 2007), entry(2, 'Ordinary: After Story', 'TV', 24, 2008),
    entry(3, 'Ordinary Film', 'MOVIE', 1, 2007)];
  const lookup = async query => ({ state: 'candidates', candidates: query === 'Ordinary' ? catalog : [] });
  const { imported, unresolved } = await importMetadata([
    { key: 's2', title: 'Ordinary', referenceSeries: 'Ordinary', season: 2, posts: [{ episode: 1 }, { episode: 2 }] },
    { key: 'special', title: 'Ordinary - Break 0X', referenceSeries: 'Ordinary', edition: 'Special', posts: [{}] },
  ], { sleep: async () => {}, lookup });
  assert.deepEqual([...imported].map(([key, item]) => [key, item.id]), [['s2', 2]]);
  assert.deepEqual(unresolved.map(item => item.group.key), ['special']);
});
