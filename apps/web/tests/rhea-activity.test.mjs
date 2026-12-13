import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyReport, localDay, reduceActivity } from '../src/rhea/activity/journal.mjs';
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

test('the Iris upload context admits only an editable artist folder under Illusts/Danbooru', async () => {
  const entries = {
    artist: { id: 'artist', name: 'ていね', parents: ['catalog'], capabilities: { canAddChildren: true } },
    catalog: { id: 'catalog', name: 'Danbooru', parents: ['library'] },
    library: { id: 'library', name: 'Illusts' },
    unrelated: { id: 'unrelated', name: 'Artist', parents: ['wrong'], capabilities: { canAddChildren: true } },
    wrong: { id: 'wrong', name: 'Pixiv', parents: ['library'] },
  };
  const service = irisUploadDrive({ authorize: async id => ({ file: entries[id] }) });
  assert.equal((await service.authorize('artist', true)).file.id, 'artist');
  await assert.rejects(service.authorize('unrelated', true), error => error.status === 403);
  await assert.rejects(service.authorize('catalog', true), error => error.status === 403);
});
