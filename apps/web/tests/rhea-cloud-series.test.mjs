import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudCatalog } from '../telegram-mtproto/cloud-catalog.mjs';
import { cloudControl } from '../telegram-mtproto/cloud.mjs';
import { cloudInput, cloudResult, cloudSeriesPage } from '../src/rhea/cloud/contract.mjs';
import { buildSeries, episodeOf, parseCover, releaseName, seasonOf, seriesSummary } from '../src/rhea/cloud/series.mjs';
import { captionWithCoverDetails, coverDetails, coverDetailsLimit } from '../src/rhea/library/catalog-caption-contract.mjs';
import { Api, fakeForum } from './support/fake-telegram-cloud.mjs';

const sheet = (id, title, extra = {}) => coverDetails({ provider: 'mal', id, titles: [title, 'Aurora English'], format: 'TV',
  year: 2020, episodes: 12, studios: ['Example Studio'], genres: ['Drama', 'Fantasy'], status: 'finished_airing', score: 8.25,
  synopsis: 'A synthetic synopsis.', ...extra }, { extended: true, fansub: 'ExampleSubs' });
const cover = (title, id, extra) => captionWithCoverDetails(title + ' [1,20 GiB]', sheet(id, title, extra));

test('a cover caption gives the work, its MyAnimeList entry and its sheet', () => {
  const parsed = parseCover(cover('Aurora Academy 2nd Season', 77));
  assert.equal(parsed.title, 'Aurora Academy 2nd Season');
  assert.equal(parsed.malId, 77);
  assert.equal(parsed.format, 'TV');
  assert.equal(parsed.year, 2020);
  assert.equal(parsed.episodes, 12);
  assert.equal(parsed.score, 8.25);
  assert.equal(parsed.status, 'Finalizado');
  assert.deepEqual(parsed.studios, ['Example Studio']);
  assert.deepEqual(parsed.genres, ['Drama', 'Fantasy']);
  assert.equal(parsed.synopsis, 'A synthetic synopsis.');
  assert.deepEqual(parsed.aliases, ['Aurora English']);
  assert.deepEqual(parseCover('Plain Cover [300 MB]').aliases, []);
  assert.equal(parseCover('Plain Cover [300 MB]').malId, undefined);
});

test('the corrected caption name is used only when it is the same name as the file', () => {
  const caption = '[EX]Aurora_Academy_3rd_13_[1920x1080][HEVC][C8CEF009]';
  const stored = 'EXAurora_Academy_3rd_13_1920x1080HEVCC8CEF009.mkv';
  assert.equal(releaseName(stored, caption), caption);
  assert.equal(releaseName(stored, 'an unrelated note'), 'EXAurora_Academy_3rd_13_1920x1080HEVCC8CEF009');
});

test('episodes are read from the release forms of the library', () => {
  const episode = name => episodeOf(name).episode;
  assert.equal(episode('[EX]Aurora_Academy_3rd_13_[1920x1080][HEVC][C8CEF009]'), 13);
  assert.equal(episode('[EX]Aurora_Academy_4th_04_V2_[1920x1080][HEVC][0E7204DD]'), 4);
  assert.equal(episode('[EX]Aurora_Academy_3rd_16_Final_[1920x1080][HEVC][157B1A21]'), 16);
  assert.equal(episode('[EX]Aurora_Academy_4th_05_[1920x1080][HEVC][E6C47091'), 5);
  assert.equal(episode('[ExampleSubs] Aurora Academy - 07 [BD 1080p]'), 7);
  assert.equal(episode('Aurora.Academy.S02E03.1080p'), 3);
  assert.equal(episodeOf('Aurora.Academy.S02E03.1080p').season, 2);
  assert.equal(episode('[EX] Aurora Movie [1080p]'), undefined);
});

test('seasons and editions are told apart from the title', () => {
  assert.deepEqual(seasonOf('Aurora Academy 4th Season'), { base: 'Aurora Academy', season: 4 });
  assert.deepEqual(seasonOf('Aurora Academy III'), { base: 'Aurora Academy', season: 3 });
  assert.deepEqual(seasonOf('Aurora Academy 2'), { base: 'Aurora Academy', season: 2 });
  assert.deepEqual(seasonOf('Aurora Academy Season 2 Part 2'), { base: 'Aurora Academy', season: 2, part: 2 });
  assert.deepEqual(seasonOf('Aurora Academy OVA'), { base: 'Aurora Academy', edition: 'OVA' });
  assert.deepEqual(seasonOf('Aurora 86'), { base: 'Aurora 86' });
  assert.deepEqual(seasonOf('Aurora (Movie)'), { base: 'Aurora', edition: 'MOVIE' });
});

test('files belong to the cover above them; unnamed and uncovered ones are reported', () => {
  const file = (id, name, caption = '') => ({ id, kind: 'file', name, caption, size: 10 });
  const series = buildSeries([
    { id: 1, kind: 'cover', caption: cover('Aurora Academy', 70) },
    file(2, 'EXAurora_Academy_02.mkv', '[EX]Aurora_Academy_02'),
    file(3, 'EXAurora_Academy_01.mkv', '[EX]Aurora_Academy_01'),
    { id: 4, kind: 'cover', caption: cover('Aurora Academy: Night Arc', 71) },
    file(5, '[EX] Aurora Academy Night Arc - 01.mkv'),
    file(6, 'EXBorealis_01.mkv', '[EX]Borealis_01'),
    file(7, '[EX] Aurora Academy Night Arc - 02.mkv'),
  ]);
  assert.deepEqual(series.map(item => [item.title, item.files.map(row => row.id), item.cover]), [
    ['Aurora Academy', [3, 2], true],
    ['Aurora Academy: Night Arc', [5, 7], true],
    ['Borealis', [6], false],
  ]);
  assert.equal(series[0].unordered, true);
  assert.equal(series[1].unordered, false);
  assert.equal(series[1].work, series[0].work);
  assert.equal(series[1].workTitle, 'Aurora Academy');
  assert.equal(series[0].files[0].fansub, 'EX');
});

const config = { key: 'f'.repeat(43), cloudViewOnly: true, forum: { channelId: '701' } };

function fixture(episodes = 2) {
  const forum = fakeForum({ topics: [[2, 'Letter A'], [3, 'Letter A [NEW]']] });
  const bytes = Buffer.from('episode');
  forum.add({ id: 10, folder: 3, kind: 'photo', bytes, caption: cover('Aurora Academy', 70) });
  for (let i = 1; i <= episodes; i++) {
    const tag = String(i).padStart(3, '0');
    forum.add({ id: 10 + i, folder: 3, name: 'EXAurora_Academy_' + tag + '.mkv', mime: 'video/x-matroska', bytes,
      caption: '[EX]Aurora_Academy_' + tag });
  }
  let now = 1_700_000_000;
  const provider = cloudCatalog(config, { Api, now: () => now, privateChat: async () => ({ ...forum.channel, id: 701n }),
    invoke: query => forum.invoke(query) });
  const route = cloudControl(config, { saved: async () => 'fixture',
    withClient: async (_, run) => run({ cloudCatalog: async () => provider }), exclusive: async (_, run) => run() });
  const call = async query => {
    const url = new URL('https://fixture.invalid/v1/cloud/series' + query);
    return (await route(new Request(url), url)).json();
  };
  return { forum, call, later: seconds => { now += seconds; } };
}

test('the connector indexes a whole topic once and serves series and their files', async () => {
  const { forum, call, later } = fixture(cloudSeriesPage + 5);
  const list = await call('?folder=3');
  assert.equal(list.state, 'cloud_series');
  assert.equal(list.status, 'ready');
  assert.equal(list.series.length, 1);
  assert.equal(list.series[0].title, 'Aurora Academy');
  assert.equal(list.series[0].malId, 70);
  assert.equal(list.series[0].files, cloudSeriesPage + 5);
  assert.match(list.series[0].link, /\/701\/10$/);
  const reads = () => forum.state.log.filter(name => name === 'messages.GetReplies').length;
  const indexed = reads();
  assert.ok(indexed >= 3);

  const first = await call('?folder=3&id=10');
  assert.equal(first.files.length, cloudSeriesPage);
  assert.equal(first.files[0].episode, 1);
  assert.equal(first.files[0].name, '[EX]Aurora_Academy_001');
  assert.equal(first.series[0].synopsis, 'A synthetic synopsis.');
  const rest = await call('?folder=3&id=10&after=' + first.next);
  assert.equal(rest.files.length, 5);
  assert.equal(rest.next, null);
  assert.equal(reads(), indexed);

  await call('?folder=3&fresh=1');
  assert.equal(reads(), indexed * 2);
  later(601);
  await call('?folder=3');
  assert.equal(reads(), indexed * 3);
});

test('series are read only from organized topics with valid input', async () => {
  const { call } = fixture();
  assert.equal((await call('?folder=2')).status, 'unavailable');
  assert.equal((await call('?folder=3&id=999')).status, 'unavailable');
  assert.equal((await call('')).state, 'invalid_request');
  assert.equal(cloudInput('series', 'folder=3&fresh=2'), null);
  assert.equal(cloudInput('series', 'folder=3&q=x'), null);
  assert.deepEqual(cloudInput('series', 'folder=3&id=4&after=200'), { folder: 3, id: 4, after: 200 });
});

test('the series answer drops anything outside its shape', async () => {
  const base = { folder: 3, status: 'ready', checkedAt: 1, next: null, files: [], topic: 'Letter A [NEW]' };
  const row = { id: 10, title: 'Aurora', link: 'https://t.me/c/701/10', accessHash: '9', malId: -1, format: 'X', files: 1 };
  const out = await cloudResult('cloud_series', { ...base, series: [row] }, 'series').json();
  assert.equal(Object.hasOwn(out.series[0], 'accessHash'), false);
  assert.equal(Object.hasOwn(out.series[0], 'malId'), false);
  assert.equal(Object.hasOwn(out.series[0], 'format'), false);
  const colon = await cloudResult('cloud_series', { ...base, series: [{ ...row, title: 'Aurora: Zero / Night?\u202e' }] }, 'series').json();
  assert.equal(colon.series[0].title, 'Aurora: Zero / Night?');
  const bad = await cloudResult('cloud_series', { ...base, series: [{ ...row, link: 'https://example.com/10' }] }, 'series').json();
  assert.equal(bad.state, 'unavailable');
});

test('a heading keeps no size note, whatever the organizer wrote there', () => {
  for (const note of ['[1,20 GiB]', '[tamanho indisponível]', '[9,43 GB parcial]']) {
    assert.equal(parseCover('Aurora Academy ' + note).title, 'Aurora Academy');
  }
});

test('the cover to complete is returned with its caption exactly as stored', async () => {
  const base = { folder: 3, status: 'ready', checkedAt: 1, next: null, files: [], series: [], topic: 'Letter A [NEW]' };
  const target = { channelId: '701', caption: 'Aurora: Zero [1,20 GiB]\n\nnote?' };
  assert.deepEqual((await cloudResult('cloud_series', { ...base, target }, 'series').json()).target, target);
  for (const wrong of [{ ...target, channelId: 'x' }, { ...target, caption: 'x'.repeat(1025) }, undefined]) {
    assert.equal(Object.hasOwn(await cloudResult('cloud_series', { ...base, target: wrong }, 'series').json(), 'target'), false);
  }
});

const under = id => ({ id, kind: 'cover', caption: 'Ryousou 5 Aurora\nOutros títulos: 5 Auroras a Night' });
const upload = (id, name, size = 10) => ({ id, kind: 'file', name, size, caption: '' });

test('one work keeps every release group, however each name spells it or lost its brackets', () => {
  const [work, ...others] = buildSeries([under(1),
    upload(2, 'EmmidSubs_&_Eternal_Animes_Ryousou_5_Aurora_1080p_BluRay.mkv'),
    upload(3, 'EmmidSubs_&_Eternal_Animes_Ryousou_5_Aurora_1080p_BluRay.mkv'),
    upload(4, 'EARyosou_5_aurora_03_A_Third_NightBDRIP.mkv'),
    upload(5, '[EA]Ryosou_5_aurora_02_[BDRIP].mkv'),
    upload(6, 'EARyosou_5_aurora_01_A_First_NightBDRIP.mkv'),
    upload(7, '[ExampleSubs]5_auroras_a_night[BD-1080].mp4')]);
  assert.deepEqual(others, []);
  assert.deepEqual(work.files.map(file => [file.id, file.fansub, file.episode]), [
    [2, 'EmmidSubs & Eternal Animes', undefined], [6, 'Eternal Animes', 1], [5, 'Eternal Animes', 2],
    [4, 'Eternal Animes', 3], [7, 'ExampleSubs', undefined]]);
});

test('a file of another work leaves the cover above it, and the parts of an archive are all kept', () => {
  const series = buildSeries([{ id: 1, kind: 'cover', caption: 'Borealis Tide' },
    upload(2, '[ExampleSubs] Borealis Tide - 01.mkv'), upload(3, 'Yami_Lantern_Keepers_01_BD_1080p.mkv'),
    upload(4, 'Yami_Lantern_Keepers_01_BD_1080p.mkv'), upload(5, '[ExampleSubs] Borealis Story - 01.mkv'),
    upload(6, 'Borealis_Tide_BD.rar'), upload(7, 'Borealis_Tide_BD.rar'),
    { id: 8, kind: 'cover', caption: 'Deng Long' }, upload(9, '[ExampleSubs] Lantern Road - 13.mkv')]);
  assert.deepEqual(series.map(item => [item.title, item.files.map(file => file.id)]), [
    ['Borealis Tide', [6, 7, 2]], ['Lantern Keepers', [3]], ['Borealis Story', [5]], ['Deng Long', [9]]]);
  // A cover none of whose files match keeps them, and their title is another name of it.
  assert.deepEqual(seriesSummary(series.find(item => item.id === 8)).aliases, ['Lantern Road']);
});

test('an extra stays with the work it was posted with, and a cut resolution does not split a title', () => {
  const extras = buildSeries([{ id: 1, kind: 'cover', caption: 'Borealis: After Story' },
    upload(2, '[ExampleSubs] Borealis After Story - 01.mkv'), upload(3, '[ExampleSubs] Borealis - 23 OVA.mkv')]);
  assert.deepEqual(extras.map(item => item.files.length), [2]);
  const [, apart] = buildSeries([{ id: 1, kind: 'cover', caption: 'Borealis Tide' },
    upload(2, '[ExampleSubs] Borealis Tide - 01.mkv'), upload(3, 'EALantern_Keepers_21_Final_1920x.mkv')]);
  assert.deepEqual([apart.title, apart.files[0].episode], ['Lantern Keepers', 21]);
});

test('a joint signature written with an ampersand is not part of the title', () => {
  const [, apart] = buildSeries([{ id: 1, kind: 'cover', caption: 'Borealis Tide' },
    upload(2, '[ExampleSubs] Borealis Tide - 01.mkv'), upload(3, 'Kyoshiro&Nippon_Lantern_Keepers_Episódio_01_1080p_BDRip.mkv')]);
  assert.deepEqual([apart.title, apart.files[0].fansub, apart.files[0].episode], ['Lantern Keepers', 'Kyoshiro & Nippon', 1]);
});

test('a group is written as it writes its own name', () => {
  const [work] = buildSeries([{ id: 1, kind: 'cover', caption: 'Borealis Tide' },
    upload(2, '[KiyoteruFansub]Borealis_Tide_01[BD-1080].mp4')]);
  assert.equal(work.files[0].fansub, 'Kiyoteru Fansub');
});

const files = (from, names, size = 100) => names.map((name, index) => ({ id: from + index, kind: 'file', name, caption: '', size: size + from + index }));
const shown = series => series.map(item => [item.title, item.files.map(file => file.id)]);
const published = (id, title, mal, extra) => ({ id, kind: 'cover', caption: cover(title, mal, extra) });

test('a file that carries another cover\'s whole name goes to it, wherever that cover was posted', () => {
  // Two covers posted above each other's episodes, and a season posted before its own cover.
  const series = buildSeries([
    published(1, 'Aurora: Late Story', 2), ...files(2, ['Aurora - 01.mkv', 'Aurora - 02.mkv']),
    published(4, 'Aurora', 1), ...files(5, ['Aurora Late Story - 01.mkv', 'Aurora Late Story - 02.mkv']),
    published(7, 'Borealis', 3), ...files(8, ['Borealis - 01.mkv', 'Borealis 2nd Season - 01.mkv']),
    published(10, 'Borealis 2nd Season', 4),
  ]);
  assert.deepEqual(shown(series), [['Aurora: Late Story', [5, 6]], ['Aurora', [2, 3]], ['Borealis', [8]], ['Borealis 2nd Season', [9]]]);
  assert.ok(series.every(item => !item.unordered && !item.duplicates.length));
});

test('a later season keeps the files that only repeat the name of the first', () => {
  const series = buildSeries([
    published(1, 'Aurora', 1), published(2, 'Aurora 2nd Season', 2), ...files(3, ['Aurora - 13.mkv', 'Aurora - 14.mkv']),
  ]);
  assert.deepEqual(shown(series), [['Aurora', []], ['Aurora 2nd Season', [3, 4]]]);
});

test('a film goes to the film cover, and the cover repeated without a sheet is only marked', () => {
  const series = buildSeries([
    published(1, 'Aurora Man', 1), ...files(2, ['Aurora Man - 01.mkv', 'Aurora Man - 02.mkv']),
    ...files(4, ['Kyoshiro_Aurora_Man_Filme_1_Reze_Hen_WEB_DL_Dual_audio_1080p_1.mkv']),
    { id: 5, kind: 'cover', caption: 'Aurora Man: Reze-hen [2.2GB]' },
    published(6, 'Aurora Man Movie: Reze-hen', 2, { format: 'MOVIE' }), ...files(7, ['Aurora Man The Movie Reze Arc.mkv']),
  ]);
  assert.deepEqual(shown(series), [['Aurora Man', [2, 3]], ['Aurora Man Movie: Reze-hen', [7, 4]]]);
  assert.deepEqual(series.map(item => [item.id, item.duplicates, item.unordered]), [[1, [], false], [6, [5], false]]);
  assert.deepEqual(seriesSummary(series[1]).duplicates, [5]);
  assert.equal(seriesSummary(series[0]).duplicates, undefined);
  assert.equal(series[1].files[1].fansub, 'Kyoshiro');
});

test('a placeholder cover with no files of its own is a repeated cover; a work of another sheet is not', () => {
  const series = buildSeries([
    published(1, 'Aurora 2nd Season', 1), ...files(2, ['Aurora 2nd Season - 01.mkv']),
    published(3, 'Aurora 2nd Season', 1), published(4, 'Borealis', 2), ...files(5, ['Borealis - 01.mkv']),
    published(6, 'Borealis 1st Season', 3), published(7, 'Cassini Movie', 4),
  ]);
  assert.deepEqual(series.map(item => [item.id, item.duplicates]), [[1, [3]], [4, []], [6, []], [7, []]]);
});

test('a film cover beside its series is not a repeat only because its files are missing', () => {
  const series = buildSeries([
    published(1, 'Aurora', 1), ...files(2, ['Aurora - 01.mkv']), published(3, 'Aurora Movie', 2),
    published(4, 'Borealis', 3), ...files(5, ['Borealis - 01.mkv']), { id: 6, kind: 'cover', caption: 'Borealis Movie [1,20 GiB]' },
  ]);
  assert.deepEqual(series.flatMap(item => item.duplicates ?? []), []);
});

test('a cover published after its only file is found by its long name', () => {
  const series = buildSeries([
    published(1, 'Borealis', 1), ...files(2, ['Borealis - 01.mkv', 'ESPECIALAurora_The_Origination_Private_Place_TEST.mkv']),
    published(4, 'Aurora the Origination: Private Place', 2),
  ]);
  assert.deepEqual(shown(series), [['Borealis', [2]], ['Aurora the Origination: Private Place', [3]]]);
});

test('only an episode behind another of the same release is out of order', () => {
  const unordered = names => buildSeries([published(1, 'Aurora', 1), ...files(2, names)])[0].unordered;
  assert.equal(unordered(['Aurora - 02.mkv', 'Aurora - 01.mkv']), true);
  assert.equal(unordered(['Aurora - 13.mkv', 'Aurora OVA - 01.mkv']), false);
  assert.equal(unordered(['Aurora - 13.mkv', 'Aurora 2nd - 01.mkv']), false);
  assert.equal(unordered(['Aurora - 13.mkv', 'Aurora Especial - 01.mkv']), false);
});

test('two encodes of one season are not episodes out of order', () => {
  const unordered = names => buildSeries([published(1, 'Aurora', 1), ...files(2, names)])[0].unordered;
  assert.equal(unordered(['Aurora 2nd - 13 [BD 1080p HEVC DUAL].mkv', 'Aurora_2nd_01_[1920x1080][BDRIP][Hi10p].mkv']), false);
  assert.equal(unordered(['Aurora 2nd - 13 [BD 1080p HEVC DUAL].mkv', 'Aurora 2nd - 01 [BD 1080p HEVC DUAL].mkv']), true);
});

test('a sheet with a long synopsis stays within the limit the reader accepts', () => {
  for (let size = 700; size < 900; size += 1) {
    const sheet = coverDetails({ provider: 'mal', id: 40295, titles: ['Another World'], synopsis: 'a'.repeat(size) }, { extended: true });
    assert.ok(sheet.length <= coverDetailsLimit);
  }
  assert.ok(coverDetails({ provider: 'mal', id: 1, titles: ['A'], synopsis: 'a'.repeat(2000) }, { extended: true }).length <= coverDetailsLimit);
});
