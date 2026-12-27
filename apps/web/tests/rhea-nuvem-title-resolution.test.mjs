import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSeries, seriesSummary } from '../src/rhea/cloud/series.mjs';
import { groupWorks } from '../src/rhea/cloud/series-catalog.mjs';
import { recordStore } from '../src/rhea/cloud/series-records.mjs';

test('Rebuild covers associate with explicitly numbered films rather than neighboring covers', () => {
  const cover = (id, caption) => ({ id, kind: 'cover', caption });
  const file = (id, name) => ({ id, kind: 'file', name, size: 1 });
  const series = buildSeries([
    cover(1, 'Evangelion Shin Movie: Ha'), cover(2, 'Evangelion Shin Movie: Jo'),
    file(3, '[Example] Rebuild of Evangelion 2.22 - You Can (Not) Advance (2009) [1080p].mkv'),
    file(4, '[Example] - Rebuild of Evangelion 1.11 - You Are (Not) Alone (2007) [1080p].mkv'),
    cover(5, 'Evangelion Shin Movie: Kyuu'),
    file(6, '[Example] Evangelion 3.33 - You Can (Not) Redo [1080p].mkv'),
    file(7, '[Other] Rebuild of Evangelion 3.33 - You Can (Not) Redo (2012) [720p].mkv'),
    cover(8, 'Evangelion: 3.0+1.0 Thrice Upon a Time'),
    file(9, '[Example] Evangelion 3.0+1.01 - Thrice Upon a Time [1080p].mkv'),
  ]);
  assert.deepEqual(series.map(item => [item.id, item.files.map(file => file.id)]), [[1, [3]], [2, [4]], [5, [6, 7]], [8, [9]]]);
  const works = groupWorks(series.map(seriesSummary));
  assert.equal(works.length, 1);
  assert.equal(works[0].title, 'Evangelion');
  assert.deepEqual(works[0].entries.map(item => item.id), [2, 1, 5, 8]);
});

test('an alternate recorded name is queried after an exact title miss', async () => {
  const previous = globalThis.fetch;
  const queries = [];
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    queries.push(request.title);
    const candidates = request.title === 'Example Alternate' ? [{id: 1, titles: ['Example Alternate'],
      cover: 'https://cdn.myanimelist.net/images/anime/1/2l.jpg'}] : [];
    return new Response(JSON.stringify({ state: 'candidates', candidates }), { headers: {'Content-Type':'application/json'} });
  };
  try {
    const store = recordStore();
    const item = {title: 'Example Unrecognized', aliases: ['Example Alternate']};
    assert.deepEqual(await store.lookUp(item), {});
    assert.deepEqual(queries, ['Example Unrecognized', 'Example Alternate']);
    assert.equal(store.get(item).cover, 'https://cdn.myanimelist.net/images/anime/1/2l.jpg');
  } finally {
    globalThis.fetch = previous;
  }
});
