import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudFormatSize } from '../src/rhea/cloud/contract.mjs';
import { byFansub, entryIssues, entryLabel, exactCandidate, groupWorks, letterOf, searchTitle, searchWorks } from '../src/rhea/cloud/series-catalog.mjs';

const entry = (id, title, more = {}) => ({ id, title, work: title.toLowerCase().replace(/\s.*/u, ''), workTitle: title,
  studios: [], genres: [], aliases: [], fansubs: [], files: 1, cover: true, unordered: false, ...more });
const library = [
  entry(1, 'Aurora Academy', { work: 'aurora', malId: 11, year: 2001, studios: ['Synthetic Studio'] }),
  entry(2, 'Aurora Academy 2nd Season', { work: 'aurora', workTitle: 'Aurora Academy', season: 2 }),
  entry(3, 'Borealis', { malId: 13 }),
  entry(4, 'Celestial Tales', { malId: 14, files: 0, unordered: true }),
];

test('entries of one title, or related by MyAnimeList, are one work', () => {
  assert.deepEqual(groupWorks(library).map(work => work.entries.map(item => item.id)), [[1, 2], [3], [4]]);
  const info = item => item.id === 3 ? { relations: [{ id: 11, type: 'sequel' }] } :
    item.id === 4 ? { relations: [{ id: 11, type: 'character' }] } : undefined;
  assert.deepEqual(groupWorks(library, info).map(work => work.entries.map(item => item.id).sort()), [[1, 2, 3], [4]]);
});

test('seasons are named from their siblings, and what is left to organize is listed', () => {
  const [work] = groupWorks(library);
  assert.deepEqual(work.entries.map(item => entryLabel(item, work.entries)), ['1ª temporada', '2ª temporada']);
  assert.deepEqual(entryIssues(library[1]), ['sem ficha do MAL']);
  assert.deepEqual(entryIssues(library[3]), ['capa sem arquivos', 'arquivos fora de ordem no Telegram']);
  assert.deepEqual(entryIssues({ ...library[0], duplicates: [9] }).at(-1), 'capa repetida');
});

test('search understands seasons, studios, years and small typos', () => {
  const works = groupWorks(library);
  const hits = text => searchWorks(works, text).map(match => match.hits);
  assert.deepEqual(hits('aurora 2 temporada'), [[2]]);
  assert.deepEqual(hits('aurora 2001'), [[1]]);
  assert.deepEqual(hits('borealsi'), [[3]]);
  assert.deepEqual(hits('synthetic'), [[1]]);
  assert.deepEqual(hits('nothing here'), []);
  assert.equal(searchWorks(works, '').length, 3);
});

test('a title with a year is asked without it, and the year chooses the answer', () => {
  assert.deepEqual(searchTitle('Borealis (2008)'), { name: 'Borealis', year: 2008 });
  const answers = [{ titles: ['Borealis'], year: 2024, id: 1 }, { titles: ['Borealis!'], year: 2008, id: 2 }];
  assert.equal(exactCandidate('Borealis (2008)', answers).id, 2);
  assert.equal(exactCandidate('Borealis', answers).id, 1);
  assert.equal(exactCandidate('Aurora', answers), undefined);
});

test('a topic names its letter', () => {
  assert.deepEqual(['Letter O [NEW]', 'Numbers 0-9', 'Letter β', 'Extras'].map(letterOf), ['O', '0–9', 'B', 'Extras']);
});

// The same cases as the Android SeriesCatalogTest, so both screens write sizes alike.
test('sizes are written as on the phone', () => {
  assert.deepEqual([512, 4096, 1572864, 734003200].map(cloudFormatSize), ['512 B', '4,0 KB', '1,5 MB', '700 MB']);
});

test('another name of an entry finds it on MyAnimeList only when its title does not', () => {
  const answers = [{ titles: ['Lantern Keepers', 'Deng Long'], id: 1 }, { titles: ['Borealis'], id: 2 }];
  assert.equal(exactCandidate('Deng', answers, ['Lantern Keepers']).id, 1);
  assert.equal(exactCandidate('Borealis', answers, ['Lantern Keepers']).id, 2);
  assert.equal(exactCandidate('Go-toubun no Aurora', [{ titles: ['5-toubun no Aurora'], id: 3 }]).id, 3);
});

// The same case as the Android SeriesCatalogTest.
test('the files of an entry are listed by release group', () => {
  const files = [{ id: 1, fansub: 'A' }, { id: 2 }, { id: 3, fansub: 'A' }];
  assert.deepEqual(byFansub(files).map(([fansub, list]) => [fansub, list.map(file => file.id)]), [['A', [1, 3]], ['', [2]]]);
});

test('Rebuild alternate titles select only the corresponding MAL film', () => {
  const answers = [
    { titles: ['Evangelion Movie 1: Jo'], year: 2007, id: 1 },
    { titles: ['Evangelion Movie 2: Ha'], year: 2009, id: 2 },
    { titles: ['Evangelion Movie 3: Q'], year: 2012, id: 3 },
    { titles: ['Evangelion: 3.0+1.0 Thrice Upon a Time'], year: 2021, id: 4 },
  ];
  assert.equal(searchTitle('Evangelion Shin Movie: Ha').name, 'Evangelion Movie 2: Ha');
  assert.equal(exactCandidate('Evangelion Shin Movie: Jo', answers).id, 1);
  assert.equal(exactCandidate('Evangelion Shin Movie: Ha', answers).id, 2);
  assert.equal(exactCandidate('Evangelion Shin Movie: Kyuu', answers).id, 3);
  assert.equal(exactCandidate('Rebuild of Evangelion 2.22 - You Can (Not) Advance', answers).id, 2);
  assert.equal(exactCandidate('Evangelion 3.0+1.01 - Thrice Upon a Time', answers).id, 4);
  assert.equal(exactCandidate('Evangelion 3.0+1.01 - Thrice Upon a Time', [answers[2]]), undefined);
  assert.equal(exactCandidate('Evangelion Shin Movie: Ha', [answers[0], answers[2]]), undefined);
  assert.equal(exactCandidate('Evangelion Shin Movie: Ha', [answers[1], {...answers[1], id: 4}]), undefined);
  assert.equal(exactCandidate('Garupa Pico Oomori', [{titles: ['BanG Dream! Garupa☆Pico: Oomori'], id: 5}]).id, 5);
});
