import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyReport, localDay, reduceActivity } from '../src/rhea/activity/journal.mjs';
import { archiveArtist } from '../src/rhea/activity/iris-drive.mjs';
import { irisDriveMappings } from '../src/rhea/iris/drive-targets.mjs';
import { irisUploadDrive } from '../src/rhea/mobile-drive.mjs';

const base = () => ({ actions: [], days: {} });
const time = new Date(2026, 0, 12, 18).getTime();
const entry = (key, result, at = time) => ({ key, result, at });

test('groups movement receipts and retains the latest 100 actions without counting retries', () => {
  const action = { id: 'move-one', type: 'move', at: time };
  let journal = reduceActivity(base(), action, entry('file-one', 'confirmed'));
  journal = reduceActivity(journal, action, entry('file-two', 'failed'));
  journal = reduceActivity(journal, action, entry('file-one', 'confirmed'));
  assert.equal(journal.actions.length, 1);
  assert.deepEqual(journal.actions[0].receipts.map(x => x.result), ['confirmed', 'failed']);
  for (let index = 1; index <= 105; index++) {
    journal = reduceActivity(journal, { id: String(index), type: 'move', at: time + index }, entry(index, 'confirmed', time + index));
  }
  assert.equal(journal.actions.length, 100);
  assert.deepEqual(journal.actions.map(x => x.id), Array.from({ length: 100 }, (_, index) => String(105 - index)));
});

test('reports only confirmed Iris writes, without losing earlier daily totals when the audit list rotates', () => {
  const action = { id: 'archive', type: 'iris-drive', at: time };
  let journal = reduceActivity(base(), action, entry('first', 'confirmed'));
  journal = reduceActivity(journal, action, entry('first', 'confirmed'));
  journal = reduceActivity(journal, action, entry('second', 'failed'));
  journal = reduceActivity(journal, { id: 'zip', type: 'zip', at: time }, { ...entry('download', 'requested'), count: 11 });
  for (let index = 1; index <= 105; index++) {
    journal = reduceActivity(journal, { id: String(index), type: 'iris-drive', at: time + index },
      entry(index, 'confirmed', time + index));
  }
  assert.deepEqual(journal.days, { [localDay(time)]: 106 });
  const week = dailyReport(journal.days, 'week', new Date(time));
  assert.equal(week.length, 7);
  assert.deepEqual(week[0], { day: '2026-01-12', count: 106 });
  assert.deepEqual(week[6], { day: '2026-01-18', count: 0 });
  assert.equal(dailyReport(journal.days, 'month', new Date(time)).length, 31);
});

test('Iris routes Pixiv by artist ID and carries the Danbooru identity across an original substitution', () => {
  const job = { platform: 'danbooru' };
  const entry = { danbooruArtists: ['synthetic_tag'], metadata: {
    provedor_download: 'pixiv', artistas: [{ name: 'New Display Name', id: '42' }],
  } };
  assert.deepEqual(archiveArtist(job, entry, []), {
    collection: 'Pixiv', mapped: null, name: 'New Display Name (42)', pixiv: '42',
  });
  const settings = { IRIS_SUB: 'actor', SHAFT_ROOT: 'shaftRoot', SHAFT_ARTISTS: JSON.stringify([
    { tag: 'synthetic_tag', pixiv: '42', folder: 'stableDestination', backfill: true },
  ]) };
  assert.deepEqual(irisDriveMappings(settings, 'another-actor').artists, []);
  const mappings = irisDriveMappings(settings, 'actor').artists;
  assert.equal(archiveArtist(job, entry, mappings).mapped, 'stableDestination');
  assert.equal(archiveArtist(job, { metadata: { artistas: [{ name: 'synthetic_tag' }] } }, mappings).mapped, 'stableDestination');
  assert.throws(() => archiveArtist(job, entry, [...mappings, { pixiv: '42', folder: 'otherFolder' }]), /mais de um destino/);
  assert.throws(() => archiveArtist(job, { metadata: { artistas: [] } }, mappings), /autoria/);
  assert.equal(irisDriveMappings({ ...settings, SHAFT_ARTISTS: '[{}]' }, 'actor'), null);
});

test('Iris accepts editable artist folders in Danbooru and Pixiv or an explicitly mapped folder under Shaft', async () => {
  const editable = { canAddChildren: true };
  const entries = {
    danbooruArtist: { id: 'danbooruArtist', name: 'Synthetic Tag', parents: ['danbooru'], capabilities: editable },
    pixivArtist: { id: 'pixivArtist', name: 'Renamed Artist (42)', parents: ['pixiv'], capabilities: editable },
    danbooru: { id: 'danbooru', name: 'Danbooru', parents: ['illusts'] },
    pixiv: { id: 'pixiv', name: 'Pixiv', parents: ['illusts'] },
    illusts: { id: 'illusts', name: 'Illusts' },
    shaftRoot: { id: 'shaftRoot', name: 'Shaft' },
    subgroup: { id: 'subgroup', name: 'Illustrators', parents: ['shaftRoot'] },
    mapped: { id: 'mapped', name: 'New Name', parents: ['subgroup'], capabilities: editable },
    unrelated: { id: 'unrelated', name: 'Artist', parents: ['subgroup'], capabilities: editable },
  };
  const drive = { authorize: async id => ({ file: entries[id] }) };
  const service = irisUploadDrive(drive, { root: 'shaftRoot', artists: [{ folder: 'mapped' }] });
  assert.equal((await service.authorize('danbooruArtist', true)).file.id, 'danbooruArtist');
  assert.equal((await service.artistTarget('pixivArtist')).path, 'Illusts/Pixiv/Renamed Artist (42)');
  assert.equal((await service.artistTarget('mapped')).path, 'Shaft/Illustrators/New Name');
  await assert.rejects(service.authorize('unrelated', true), error => error.status === 403);
  await assert.rejects(service.authorize('danbooru', true), error => error.status === 403);
  entries.subgroup.parents = ['illusts'];
  await assert.rejects(service.authorize('mapped', true), error => error.status === 403);
  assert.equal((await service.authorize('mapped')).file.id, 'mapped');
});
