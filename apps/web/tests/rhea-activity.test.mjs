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
    collection: 'Shaft/Illusts', mapped: null, name: 'New Display Name (42)', pixiv: '42',
  });
  assert.equal(archiveArtist(job, { ...entry, mime: 'image/gif' }, []).collection, 'Shaft/Ugoira');
  assert.equal(archiveArtist(job, { ...entry, mime: 'video/mp4' }, []).collection, 'Shaft/Ugoira');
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

test('Iris routes saved Danbooru collaborations to a credited gallery artist', () => {
  const job = { platform: 'danbooru', label: 'Danbooru · selected_artist' };
  const credits = [{ name: 'collaborator' }, { name: 'selected_artist' }];
  const entry = { metadata: { provedor_download: 'danbooru', artistas: credits } };
  const mappings = [{ tag: 'selected_artist', folder: 'selectedDestination' }];
  assert.deepEqual(archiveArtist(job, entry, mappings), {
    collection: 'Danbooru', mapped: 'selectedDestination', pixiv: null, name: 'selected_artist',
  });
  assert.deepEqual(entry.metadata.artistas, [{ name: 'collaborator' }, { name: 'selected_artist' }]);
  assert.throws(() => archiveArtist({ ...job, label: 'Danbooru · unrelated_tag' }, entry, mappings), /autoria/);
  assert.throws(() => archiveArtist({ ...job, label: 'Danbooru · #123' }, entry, mappings), /autoria/);
  assert.throws(() => archiveArtist(job, { metadata: { ...entry.metadata, provedor_download: 'pixiv' } },
    mappings), /autoria/);
});

test('Iris accepts only canonical artist folders and checks the current branch and media type', async () => {
  const editable = { canAddChildren: true };
  const folder = (id, name, parent, capabilities) => ({ id, name, parents: parent ? [parent] : [],
    mimeType: 'application/vnd.google-apps.folder', capabilities });
  const entries = {
    outerRoot: folder('outerRoot', 'Illusts'),
    danbooru: folder('danbooru', 'Danbooru', 'outerRoot'),
    danbooruArtist: folder('danbooruArtist', 'Synthetic Tag', 'danbooru', editable),
    shaftRoot: folder('shaftRoot', 'Shaft', 'outerRoot'),
    staticRoot: folder('staticRoot', 'Illusts', 'shaftRoot'),
    motionRoot: folder('motionRoot', 'Ugoira', 'shaftRoot'),
    pixivArtist: folder('pixivArtist', 'Renamed Artist (42)', 'staticRoot', editable),
    motionArtist: folder('motionArtist', 'Renamed Artist (42)', 'motionRoot', editable),
    subgroup: folder('subgroup', 'Illustrators', 'staticRoot'),
    mapped: folder('mapped', 'New Name', 'subgroup', editable),
    unrelated: folder('unrelated', 'Artist', 'subgroup', editable),
    oldPixiv: folder('oldPixiv', 'Pixiv', 'outerRoot'),
    oldArtist: folder('oldArtist', 'Legacy Artist (42)', 'oldPixiv', editable),
    portfolio: folder('portfolio', 'Portfolio', 'outerRoot'),
    portfolioArtist: folder('portfolioArtist', 'Artist', 'portfolio', editable),
  };
  const drive = { authorize: async id => ({ file: entries[id] }) };
  const service = irisUploadDrive(drive, { root: 'shaftRoot', artists: [{ folder: 'mapped' }] });
  assert.equal((await service.authorize('danbooruArtist', true, 'image/gif')).file.id, 'danbooruArtist');
  assert.equal((await service.artistTarget('pixivArtist')).path, 'Illusts/Shaft/Illusts/Renamed Artist (42)');
  assert.equal((await service.artistTarget('mapped')).path, 'Illusts/Shaft/Illusts/Illustrators/New Name');
  assert.equal((await service.authorize('motionArtist', true, 'image/gif')).branch, 'Shaft/Ugoira');
  await assert.rejects(service.authorize('motionArtist', true, 'image/jpeg'), { status: 403 });
  await assert.rejects(service.authorize('pixivArtist', true, 'image/gif'), { status: 403 });
  for (const id of ['unrelated', 'danbooru', 'oldArtist', 'portfolioArtist']) {
    await assert.rejects(service.authorize(id, true), { status: 403 });
  }
  entries.subgroup.parents = ['shaftRoot'];
  await assert.rejects(service.authorize('mapped', true), { status: 403 });
  assert.equal((await service.authorize('mapped')).file.id, 'mapped');
});
