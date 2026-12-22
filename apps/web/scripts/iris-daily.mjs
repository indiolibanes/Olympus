// Single-owner, single-volume job scheduled at 18:00 America/Campo_Grande.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { irisRequest } from '../src/rhea/iris/server.mjs';
import { pixivSource } from '../src/rhea/iris/pixiv-source.mjs';
import { digest, hyperion, validId } from './iris-daily/drive.mjs';
import { savedArtistTags } from './iris-daily/danbooru.mjs';

const origin = 'https://iris.invalid';
const danbooru = 'https://danbooru.donmai.us';
const pixivOrigin = 'https://www.pixiv.net';

const filteredWork = Symbol('filtered work');

function booruUrl(tag) {
  return danbooru + '/posts?' + new URLSearchParams({ tags: tag });
}

function profileUrl(pixiv) {
  return pixivOrigin + '/users/' + pixiv;
}

function storeDay(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande', dateStyle: 'short' }).format(now);
}

function artistKey({ tag, pixiv, folder }) {
  if (!validId(folder) || (!tag && !pixiv) || (tag && !/^[^\s:]+$/.test(tag)) ||
    (pixiv && !/^[1-9]\d{0,19}$/.test(pixiv))) throw new Error('Invalid artist');
  return JSON.stringify([tag, pixiv, folder]);
}

function processor(artist, state, api, drive, now, phase) {
  const { tag, pixiv, folder } = artist;
  const works = new Map();
  const day = storeDay(now);
  const summaryKey = 'activity:' + day + ':' + phase + ':' + artistKey(artist);
  const summary = state.get(summaryKey) ?? { manual: 0, iris: 0, unavailable: 0, ambiguous: 0 };
  const saveSummary = () => state.set(summaryKey, summary);
  const keyOf = item => 'saved:' + folder + ':' + item.historyKey;
  async function record(item, receipt, previous) {
    const key = keyOf(item);
    if (!previous || previous.id !== receipt.id || previous.checksum !== receipt.checksum) {
      state.set(key, receipt);
      summary[receipt.origin]++;
      saveSummary();
    }
    return receipt;
  }
  async function store(item, fallback) {
    const previous = state.get(keyOf(item));
    const existing = await drive.find(folder, item, previous);
    if (existing) return record(item, existing, previous);
    const receipt = fallback ?? await drive.archive(folder, { ...item, artistTag: tag, position: summary.iris + 1 }, await api({ mode: 'file', token: item.token }));
    return record(item, receipt, previous);
  }
  async function linkedOriginal(post) {
    const linked = post.source && pixivSource(new URL(post.source));
    const work = linked?.work ?? post.pixivWorkId;
    if (!work || (linked?.work && post.pixivWorkId && linked.work !== post.pixivWorkId)) return null;
    if (!works.has(work)) {
      const pages = [];
      let before;
      do {
        let result;
        try { result = await api({ mode: 'scan', url: pixivOrigin + '/artworks/' + work, before }, { linked: true }); }
        catch (error) {
          if (error.status === 404) return null;
          throw error;
        }
        // Pixiv marks this work as adult or generated: the repost must not get around the mapping's filters.
        if (result.filtered && !result.items.length) return filteredWork;
        if (result.skipped) return null;
        pages.push(...result.items);
        before = result.next;
      } while (before);
      works.set(work, pages);
    }
    const pages = works.get(work);
    const match = pages.length === 1 && pages[0].pageCount === 1 ? pages[0] : pages.find(p => linked?.original?.endsWith('/' + p.name));
    if (match?.token && (!pixiv || match.artists.some(a => a.id === String(pixiv)))) return match;
    summary.ambiguous++;
    saveSummary();
    return null;
  }
  async function processPage(page, provider, inRange) {
    summary.unavailable += (page.skipped ?? 0) + (page.omissions?.filter(o =>
      !['adult_filter', 'ai_filter'].includes(o.reason)).length ?? 0);
    saveSummary();
    for (const item of page.items) {
      if (!inRange(item)) continue;
      if (!item.token) {
        summary.unavailable++;
        saveSummary();
        continue;
      }
      if (provider === 'pixiv') {
        if (item.artists.some(a => a.id === String(pixiv))) await store(item);
        continue;
      }
      if (!item.artists.some(a => a.name === tag)) continue;
      const previous = state.get(keyOf(item));
      const existing = await drive.find(folder, item, previous);
      let receipt;
      if (existing) {
        receipt = await record(item, existing, previous);
      } else {
        const original = await linkedOriginal(item);
        if (original === filteredWork) {
          summary.filtered = (summary.filtered ?? 0) + 1;
          saveSummary();
          continue;
        }
        receipt = await store(item, original ? await store(original) : null);
      }
      // A manual archive is acknowledged without further writes to either provider.
      const favoriteKey = 'favorite:' + item.historyKey;
      if (receipt.origin === 'iris' && !state.get(favoriteKey)) {
        const favorite = await api({ mode: 'favorite', token: item.token });
        if (!favorite.saved) throw new Error('Unconfirmed favorite');
        state.set(favoriteKey, true);
      }
    }
  }
  return { processPage, summary };
}

export async function synchronize(artist, state, api, drive, now = Date.now(), limits = { daily: 8, history: 1 }) {
  const { tag, pixiv } = artist;
  const identifier = artistKey(artist);
  const dailyProcessor = processor(artist, state, api, drive, now, 'daily');
  const historyProcessor = processor(artist, state, api, drive, now, 'history');
  const sources = [];
  if (pixiv) sources.push({ name: 'pixiv', url: profileUrl(pixiv) });
  if (tag) sources.push({ name: 'danbooru', url: booruUrl(tag) });
  const baselineKey = 'since:' + identifier;
  const baseline = state.get(baselineKey) ?? now;
  state.set(baselineKey, baseline);

  let dailyPending = false;
  let historyPending = false;
  for (const source of sources) {
    const key = source.name + ':' + identifier;
    const dailyKey = 'daily:' + key;
    const historyKey = 'history:' + key + ':' + (artist.backfillRevision ?? 'initial');
    const daily = state.get(dailyKey) ?? { since: baseline };
    const scans = [];
    if (daily.since < now) scans.push({
      key: dailyKey, limit: limits.daily, cursor: daily.cursor, until: daily.until ?? now, since: daily.since,
    });
    const history = state.get(historyKey);
    if (artist.backfill && !history?.done) scans.push({
      key: historyKey, limit: limits.history, cursor: history?.cursor, until: baseline, since: null,
    });
    for (const scan of scans) {
      const historical = scan.since === null;
      const { processPage } = historical ? historyProcessor : dailyProcessor;
      // A slice never commits progress beyond a page until all its writes are confirmed.
      let cursor = scan.cursor;
      for (let i = 0; i < scan.limit; i++) {
        const page = await api({ mode: 'scan', url: source.url, before: cursor }, { catalog: source.name === 'pixiv' });
        const eligible = item => Number.isFinite(item.postedAt) && item.postedAt >= (scan.since ?? 0) &&
          item.postedAt < scan.until;
        if (page.items.some(item => !Number.isFinite(item.postedAt))) throw new Error('Missing publication date');
        await processPage(page, source.name, eligible);
        const crossed = scan.since !== null && page.items.length &&
          page.items.every(item => item.postedAt < scan.since);
        const next = crossed ? null : page.next;
        if (next && JSON.stringify(next) === JSON.stringify(cursor)) throw new Error('Catalogue cursor stalled');
        cursor = next;
        if (!cursor) {
          state.set(scan.key, scan.since === null ? { done: true } : { since: scan.until });
          break;
        }
        state.set(scan.key, { cursor, since: scan.since, until: scan.until });
      }
      if (historical) historyPending ||= Boolean(cursor);
      else dailyPending ||= Boolean(cursor);
    }
  }
  const { summary } = dailyProcessor;
  return { daily: summary, history: historyProcessor.summary, dailyPending, historyPending,
    manualOnly: summary.manual > 0 && !summary.iris && !summary.unavailable && !dailyPending };
}

// Logs and the run record carry counts and short causes only. A JSON error can quote the configuration, so its text is dropped.
const cause = error => error instanceof SyntaxError ? 'Invalid JSON configuration'
  : String(error?.message ?? 'incomplete').slice(0, 160);

// last-run.json answers "did the 18:00 run work?"; runs.jsonl keeps one line per finished run.
function runRecord(env, log) {
  const startedAt = new Date().toISOString();
  const report = { status: 'running', startedAt, artists: 0, succeeded: 0, failed: 0, skipped: 0,
    manual: 0, iris: 0, filtered: 0, unavailable: 0, ambiguous: 0, pending: 0, errors: [] };
  const folder = env.SHAFT_DB ? dirname(env.SHAFT_DB) : null;
  const write = (name, text, options) => {
    if (!folder) return;
    try { writeFileSync(join(folder, name), text, { mode: 0o600, ...options }); }
    catch { log.error('Iris daily: could not write ' + name); }
  };
  const save = () => write('last-run.json', JSON.stringify(report, null, 2) + '\n');
  return {
    report,
    save,
    fail(step, error) {
      const message = step + ': ' + cause(error);
      if (report.errors.length < 20) report.errors.push(message);
      log.error('Iris daily error · ' + message);
    },
    finish() {
      report.status = !report.errors.length ? 'success' : report.succeeded ? 'partial' : 'failed';
      report.finishedAt = new Date().toISOString();
      save();
      write('runs.jsonl', JSON.stringify(report) + '\n', { flag: 'a' });
      const { errors, ...counts } = report;
      (report.status === 'success' ? log.info : log.error)('Iris daily ' + report.status.toUpperCase() + ' ' + JSON.stringify(counts));
      return report;
    },
  };
}

export async function run(env, { openDrive = hyperion, importTags = savedArtistTags, sync = synchronize, log = console } = {}) {
  const record = runRecord(env, log);
  const { report } = record;
  let db;
  try {
    log.info('Iris daily started ' + report.startedAt);
    record.save();
    for (const key of ['SHAFT_DB','SHAFT_ROOT','IRIS_SUB','DANBOORU_FAVORITES',
      'HYPERION_CLIENT_ID','HYPERION_CLIENT_SECRET','HYPERION_REFRESH_TOKEN']) {
      if (!env[key]) throw new Error('Missing ' + key);
    }
    if (!validId(env.SHAFT_ROOT) || JSON.parse(env.DANBOORU_FAVORITES).sub !== env.IRIS_SUB) throw new Error('Invalid scope');
    const historyPages = Number(env.SHAFT_HISTORY_PAGES ?? 2);
    if (!Number.isInteger(historyPages) || historyPages < 1 || historyPages > 10) throw new Error('Invalid history budget');
    const artists = JSON.parse(env.SHAFT_ARTISTS || '[]');
    if (!Array.isArray(artists) || (!artists.length && !env.SHAFT_SAVED_SEARCH_LABEL)) throw new Error('Missing artist mappings');
    db = new DatabaseSync(env.SHAFT_DB);
    db.exec('CREATE TABLE IF NOT EXISTS ledger (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const scope = digest(JSON.stringify([env.IRIS_SUB, env.SHAFT_ROOT]));
    const state = {
      get: key => JSON.parse(db.prepare('SELECT value FROM ledger WHERE key=?').get(scope + key)?.value ?? 'null'),
      set: (key, value) => db.prepare('INSERT OR REPLACE INTO ledger VALUES (?,?)').run(scope + key, JSON.stringify(value)),
    };
    const drive = openDrive(env, state);
    const config = { sub: env.IRIS_SUB, secret: randomBytes(32).toString('hex'),
      danbooruRead: env.DANBOORU_READ, danbooruUserId: env.DANBOORU_USER_ID, danbooruFavorites: env.DANBOORU_FAVORITES };
    const apiFor = artist => async (data, { catalog, linked } = {}) => {
      await pause(1100);
      const booru = data.url?.startsWith(danbooru + '/');
      // A Pixiv original linked from a Danbooru post follows that mapping's opt-ins.
      const optIn = booru || linked;
      const response = await irisRequest(new Request(origin, { method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, before: catalog ? undefined : data.before,
          hideAdult: !optIn || artist.includeAdult !== true, hideAi: !optIn || artist.includeAi !== true }) }),
      { ...config, ...(catalog ? { pixivCatalog: { cursor: data.before } } : {}) });
      if (!response.ok) throw Object.assign(new Error('Iris ' + response.status), { status: response.status });
      return data.mode === 'file' ? response : response.json();
    };
    if (env.SHAFT_SAVED_SEARCH_LABEL) {
      // A failed import still lets the configured artists run.
      try {
        const tags = await importTags(env);
        const configured = new Set(artists.map(a => a.tag));
        for (const tag of tags) {
          if (configured.has(tag)) continue;
          try {
            const folder = await drive.folderFor(tag);
            artists.push({ tag, folder, backfill: true });
          } catch (error) {
            record.fail('Could not bind an imported artist folder', error);
          }
        }
      } catch (error) {
        record.fail('Saved searches import failed', error);
      }
    }
    report.artists = artists.length;
    for (const [index, artist] of artists.entries()) {
      try {
        const result = await sync(artist, state, apiFor(artist), drive, Date.now(), { daily: 8, history: historyPages });
        report.succeeded++;
        for (const summary of [result.daily, result.history]) {
          for (const key of ['manual', 'iris', 'filtered', 'unavailable', 'ambiguous']) report[key] += summary?.[key] ?? 0;
        }
        if (result.dailyPending) report.pending++;
        log.info('Artist ' + index + ' ok ' + JSON.stringify(result));
      } catch (error) {
        report.failed++;
        record.fail('Artist ' + index, error);
        if (error.status === 429 || error.message === 'HTTP 429') {
          report.skipped = artists.length - index - 1;
          break;
        }
      }
    }
  } catch (error) {
    record.fail('Run aborted', error);
  } finally { db?.close(); }
  return record.finish();
}

if (import.meta.main && (await run(process.env)).status !== 'success') process.exitCode = 1;
