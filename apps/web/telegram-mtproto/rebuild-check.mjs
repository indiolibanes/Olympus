import { createHash, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { mirrorIssue } from '../src/rhea/library/mirror-contract.mjs';
import { organizationInput, rebuildRequestLimit } from '../src/rhea/library/organization-contract.mjs';
import { sessionStore } from './session-store.mjs';

const idFor = plan => createHash('sha256').update(JSON.stringify(plan)).digest('hex');

// What the screens need to know about a destination that holds publications; post ids never leave the reader.
const summary = ({ group, title, topicId, channelId, total, files, missing }) => ({ group, title, topicId, channelId,
  total, files, missing: missing.length, ...(missing.length && { examples: missing.slice(0, 5) }) });

// The check is durable here, and so is the owner's authorization until the reader turns it into a reconstruction.
// Progress still belongs to the reconstruction journal. `writer` reads the occupied destinations and copies.
export function rebuildCheck(config, verify, writer, restoreWait, now = Date.now) {
  const store = sessionStore(join(dirname(config.file), 'letter-rebuild-check.sealed'), config.encryptionKey,
    ['rebuild-check-v1', config.actor, config.ownerId, config.forum?.channelId, config.backupForum?.channelId],
    rebuildRequestLimit + 1024);
  let current;
  let loading;
  let changing = false;
  let running;
  let timer;
  const awaiting = entry => entry && !entry.outcome;

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => void advance(), Math.min(delay, 2_147_483_647));
    timer.unref();
  }

  function start() {
    loading ??= (async () => {
      const raw = await store.read();
      if (raw === null) return;
      const saved = JSON.parse(raw);
      const plan = organizationInput('rebuildpreview', saved?.plan);
      if (!plan?.order || !Number.isSafeInteger(saved.retryAt) || saved.retryAt < 0 ||
          (saved.outcome && !['ready', 'blocked', 'cancelled'].includes(saved.outcome.phase))) throw new Error('Invalid reconstruction check.');
      const id = idFor(plan);
      if (saved.run !== undefined && (typeof saved.run !== 'string' || !/^[a-f0-9]{64}$/.test(saved.run))) throw new Error('Invalid reconstruction check run.');
      current = { plan, id, run: saved.run ?? id, retryAt: saved.retryAt, failures: 0, outcome: saved.outcome,
        authorized: saved.authorized };
      if (current.retryAt > now()) restoreWait(current.retryAt);
      if (awaiting(current)) schedule(Math.max(0, current.retryAt - now()));
    })().catch(() => {
      console.warn('[rhea-telegram] could not restore the reconstruction check');
      // A fresh, explicitly selected plan can replace an unreadable checkpoint.
    });
    return loading;
  }

  function describe(entry) {
    const phase = entry.outcome?.phase ?? (entry.retryAt > now() ? 'waiting' : running?.entry === entry ? 'checking' : 'queued');
    const { reason, topics, clearable, backup, backedUp, total, detached } = entry.outcome ?? {};
    return { id: entry.id, run: entry.run, letter: entry.plan.letter, phase, ...(phase === 'waiting' && { retryAt: entry.retryAt }),
      ...(reason && { reason }), ...(topics && { topics }), ...(clearable && { clearable }),
      ...(backup && { backup }), ...(backedUp && { backedUp }),
      ...(total && { total }), ...(detached && { detached }), ...(entry.authorized && !entry.outcome && { authorized: true }) };
  }

  const save = ({ plan, run, retryAt, outcome, authorized }) =>
    store.write(JSON.stringify({ plan, run, retryAt, outcome, authorized }));

  // An occupied destination can be rewritten when everything in it still has a copy in the titular group.
  async function judge(entry, result, signal) {
    const issue = mirrorIssue(result.issue);
    const stop = (side, code, detail) => ({ phase: 'blocked', reason: { side, code, ...(detail && { detail }) } });
    const archived = result.issue?.detail === 'archived_rebuild';
    const blocked = issue ? stop(issue.side, issue.code, archived && 'archived_rebuild') : { phase: 'blocked' };
    if (result.state === 'mirror_preview') {
      const detached = result.mirror.posts.filter(post => post.detachedReplyTo !== undefined).length;
      return { phase: 'ready', total: result.mirror.total, ...(detached && { detached }) };
    }
    if (issue?.code !== 'destination_not_empty' || archived) return blocked;
    const found = await writer.targets(entry.plan, signal);
    // No state: the reader looked and will not empty these topics by itself.
    if (found.blocked === 'topic_name') return stop('destination', 'topic_name');
    if (found.blocked === 'history') return stop('destination', 'history_unverified');
    if (found.blocked === 'unavailable') return stop('destination', 'group_unavailable');
    if (found.blocked) return { ...blocked, topics: [] };
    if (!found.targets) return { retry: found };
    const allowed = found.targets.length > 0 && found.targets.every(target => target.allowed);
    const clearable = allowed && found.targets.every(target => !target.missing.length);
    // Files that exist only in a destination can be copied back first, when the owner agrees.
    const backup = allowed && !clearable && Boolean(found.keep);
    return { ...blocked, topics: found.targets.map(summary), ...(clearable && { clearable }), ...(backup && { backup }) };
  }

  // The authorized write: check again, empty what is safe to empty, check the empty destinations and approve.
  async function write(entry, signal) {
    let result = await verify(entry.plan, signal);
    // A safety copy never deletes and never starts the reconstruction: the letter has to be selected again.
    if (entry.authorized.backup) {
      if (result.issue?.code !== 'destination_not_empty' || result.issue.detail === 'archived_rebuild') return { retry: result };
      const kept = await writer.keep(entry.plan, signal);
      if (kept.state === 'mirror_changed') return judge(entry, result, signal);
      if (kept.state !== 'kept') return { retry: kept };
      return { phase: 'blocked', reason: { side: 'source', code: 'selection_changed' }, backedUp: true };
    }
    if (result.issue?.code === 'destination_not_empty' && result.issue.detail !== 'archived_rebuild') {
      const cleared = await writer.clear(entry.plan, signal);
      // Something in a destination lost its copy, or the permission changed: show what is there now.
      if (cleared.state === 'mirror_changed') return judge(entry, result, signal);
      if (cleared.state !== 'cleared') return { retry: cleared };
      result = await verify(entry.plan, signal);
    }
    if (result.state !== 'mirror_preview') return { retry: result };
    const detached = result.mirror.posts.filter(post => post.detachedReplyTo !== undefined).length;
    // A reply that loses its cover was not on the screen that was authorized: ask again with it named.
    if (detached !== entry.authorized.detached) {
      return { phase: 'ready', total: result.mirror.total, ...(detached && { detached }) };
    }
    if (signal.aborted) return { retry: { state: 'busy' } };
    const approved = await writer.approve(entry.plan, result.mirror.approval);
    return approved.state === 'mirror_progress' || approved.state === 'mirror_done' ? { done: true } : { retry: approved };
  }

  async function advance() {
    const entry = current;
    if (!awaiting(entry)) return;
    if (changing || running) return schedule(1000);
    if (entry.retryAt > now()) return schedule(entry.retryAt - now());
    const controller = new AbortController();
    running = { entry, controller };
    let saving = false;
    try {
      let outcome;
      let result;
      if (entry.authorized) {
        outcome = await write(entry, controller.signal);
        result = outcome.retry ?? { state: outcome.done ? 'mirror_progress' : outcome.backedUp ? 'kept' : 'mirror_preview' };
      } else {
        result = await verify(entry.plan, controller.signal);
        outcome = ['busy', 'rate_limited', 'unavailable'].includes(result.state) ? undefined :
          await judge(entry, result, controller.signal);
        if (outcome?.retry) result = outcome.retry;
      }
      if (changing || !awaiting(entry)) return;
      changing = saving = true;
      // The reconstruction now belongs to the queue: the check and its authorization are spent.
      if (outcome?.done) {
        current = undefined;
        await store.clear();
        console.info('[rhea-telegram] reconstruction authorized from the check');
        return;
      }
      if (result.state === 'busy') return schedule(2500);
      if (result.state === 'rate_limited' && result.retryAt > now()) {
        await save({ ...entry, retryAt: result.retryAt });
        entry.retryAt = result.retryAt;
        return schedule(entry.retryAt - now());
      }
      if (result.state === 'unavailable' && entry.failures++ === 0) return schedule(5000);
      if (!outcome || outcome.retry) {
        const issue = mirrorIssue(result.issue);
        outcome = { phase: 'blocked', ...(issue && { reason: { side: issue.side, code: issue.code } }) };
      }
      await save({ ...entry, retryAt: 0, outcome, authorized: undefined });
      entry.retryAt = 0;
      entry.outcome = outcome;
      entry.result = entry.authorized ? undefined : result;
      entry.authorized = undefined;
      console.info('[rhea-telegram] reconstruction check', { state: result.state,
        ...(result.issue && { code: result.issue.code, side: result.issue.side }) });
    } catch {
      if (!awaiting(entry) || (changing && !saving)) return;
      entry.outcome = { phase: 'blocked' };
      entry.result = { state: 'unavailable' };
      console.warn('[rhea-telegram] could not advance the reconstruction check');
    } finally {
      if (saving) changing = false;
      running = undefined;
    }
  }

  async function status() {
    await start();
    return current ? { state: 'rebuild_check_status', check: describe(current) } : { state: 'rebuild_check_idle' };
  }

  async function submit({ selection, retry }) {
    await start();
    if (changing) return { state: 'busy' };
    const id = idFor(selection);
    if (current) {
      if (awaiting(current)) return { state: current.id === id ? 'rebuild_check' : 'rebuild_check_conflict', check: describe(current) };
      if (current.id === id && current.outcome?.phase === 'cancelled' && !retry) {
        return { state: 'rebuild_check_cancelled', check: describe(current) };
      }
      if (current.id === id && current.result && !retry &&
          (current.result.state !== 'mirror_preview' || current.result.mirror.expiresAt > now())) return current.result;
    }
    changing = true;
    try {
      const entry = { plan: selection, id, run: randomBytes(32).toString('hex'), retryAt: current?.retryAt > now() ? current.retryAt : 0, failures: 0 };
      await save(entry);
      current = entry;
      schedule(Math.max(0, entry.retryAt - now()));
      return { state: 'rebuild_check', check: describe(entry) };
    } finally {
      changing = false;
    }
  }

  // The owner's yes, from a screen that showed this run: rewrite what is safe to empty and start the copy.
  async function approve({ run }) {
    await start();
    if (changing) return { state: 'busy' };
    const entry = current;
    if (entry?.run !== run) return { state: 'rebuild_check_conflict', ...(entry && { check: describe(entry) }) };
    if (awaiting(entry)) return { state: entry.authorized ? 'rebuild_check' : 'rebuild_check_conflict', check: describe(entry) };
    const { phase, clearable, backup, detached = 0 } = entry.outcome;
    if (phase !== 'ready' && !clearable && !backup) return { state: 'rebuild_check_conflict', check: describe(entry) };
    changing = true;
    try {
      const authorized = { detached, ...(backup && { backup }) };
      await save({ ...entry, retryAt: 0, outcome: undefined, authorized });
      Object.assign(entry, { outcome: undefined, result: undefined, authorized, retryAt: 0, failures: 0 });
      schedule(0);
      return { state: 'rebuild_check', check: describe(entry) };
    } finally {
      changing = false;
    }
  }

  // Reads the destinations again for the same plan, without asking the screen to rebuild the selection.
  async function redo({ run }) {
    await start();
    if (current?.run !== run) return { state: 'rebuild_check_conflict', ...(current && { check: describe(current) }) };
    return awaiting(current) ? { state: 'rebuild_check', check: describe(current) } :
      submit({ selection: current.plan, retry: true });
  }

  async function cancel({ run }) {
    await start();
    if (changing) return { state: 'busy' };
    const entry = current;
    if (entry?.run !== run) return { state: 'rebuild_check_cancel_conflict' };
    if (entry.outcome?.phase === 'cancelled') return { state: 'rebuild_check_cancelled', check: describe(entry) };
    if (!awaiting(entry)) return { state: 'rebuild_check_cancel_conflict' };

    changing = true;
    try {
      const outcome = { phase: 'cancelled' };
      await save({ ...entry, outcome, authorized: undefined });
      entry.outcome = outcome;
      entry.authorized = undefined;
      clearTimeout(timer);
      if (running?.entry === entry) running.controller.abort();
      return { state: 'rebuild_check_cancelled', check: describe(entry) };
    } finally {
      changing = false;
      if (awaiting(entry)) schedule(Math.max(1000, entry.retryAt - now()));
    }
  }

  async function invalidate(plan) {
    if (changing || !current?.outcome || current.outcome.phase === 'cancelled' || current.id !== idFor(plan)) return;
    changing = true;
    current = undefined;
    try {
      await store.clear();
    } catch {
      console.warn('[rhea-telegram] could not retire the reconstruction check');
    } finally {
      changing = false;
    }
  }

  return { start, submit, status, approve, redo, cancel, invalidate };
}
