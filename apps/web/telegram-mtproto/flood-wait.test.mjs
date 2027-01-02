import assert from 'node:assert/strict';
import test from 'node:test';
import { waitOutShortFlood } from './telegram.mjs';

const flood = seconds => Object.assign(new Error('flood'), { errorMessage: `FLOOD_WAIT_${seconds}` });

function reader(errors) {
  const slept = [];
  let sent = 0;
  return { slept, sent: () => sent,
    send: async () => { sent++; const error = errors.shift(); if (error) throw error; return 'page'; },
    options: { deadlineAt: 90_000, now: () => slept.reduce((sum, ms) => sum + ms, 0),
      sleep: async ms => { slept.push(ms); } } };
}

test('a short pause is waited out and the same page is read again', async () => {
  const fake = reader([flood(28), flood(6)]);
  assert.equal(await waitOutShortFlood(fake.send, fake.options), 'page');
  assert.deepEqual(fake.slept, [29_000, 7_000]);
  assert.equal(fake.sent(), 3);
});

test('a long pause, or one that does not fit the deadline, is reported to the caller', async () => {
  for (const errors of [[flood(36)], [flood(30), flood(30), flood(30)]]) {
    const last = errors.at(-1);
    const fake = reader(errors);
    await assert.rejects(waitOutShortFlood(fake.send, fake.options), error => error === last);
  }
});

test('other failures are not retried', async () => {
  const fake = reader([Object.assign(new Error('no'), { errorMessage: 'CHANNEL_PRIVATE' })]);
  await assert.rejects(waitOutShortFlood(fake.send, fake.options), /no/);
  assert.equal(fake.sent(), 1);
  assert.deepEqual(fake.slept, []);
});
