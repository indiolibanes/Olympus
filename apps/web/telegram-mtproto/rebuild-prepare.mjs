// Prepares a letter inside the reader, so a client without the web page (the Android app) can review it.
// It only reads: the topic index, the Requests inventory and the letter's own topics. The plan comes from the
// same modules the web review uses, and nothing is written to Telegram here.
import { alphabeticDestination, forumTitleLetter } from '../src/rhea/library/anime-enrichment.mjs';
import { forumPageSize } from '../src/rhea/library/forum-contract.mjs';
import { filenameReference, registerFansubs } from '../src/rhea/library/forum-names.mjs';
import { letterRebuildTopics, planLetterRebuild } from '../src/rhea/library/letter-rebuild.mjs';
import { organizationInput, rebuildIntakeScan, rebuildLetterPageLimit, rebuildLimit } from '../src/rhea/library/organization-contract.mjs';
import { publicationPlan } from '../src/rhea/library/rebuild-publications.mjs';
import { recognizeTelegramTopic } from '../src/rhea/library/unordered-recognition.mjs';

const requestsPageLimit = Math.ceil(rebuildIntakeScan / forumPageSize);
const topicPageLimit = 12;
const busyLimit = 60;
const jobDeadline = 20 * 60_000;
const listLimit = 100;

class Stop extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export function rebuildPrepare({ read, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms).unref?.()) }) {
  let job;

  // One page through the reader's own lane. Waits asked by Telegram are honoured; nothing is retried early.
  async function page(run, operation, input) {
    let busy = 0;
    let failed = 0;
    for (;;) {
      if (now() - run.started > jobDeadline) throw new Stop('timeout');
      const data = await read(operation, input);
      if (data.state === 'forum_topics' || data.state === 'forum_page') {
        delete run.retryAt;
        return data.forum;
      }
      if (data.state === 'rate_limited') {
        run.retryAt = data.retryAt ?? now() + (data.retryAfter ?? 30) * 1000;
        await sleep(Math.max(1000, run.retryAt - now() + 500));
      } else if (data.state === 'busy' && busy++ < busyLimit) await sleep(2000);
      else if (data.state === 'unavailable' && failed++ < 2) await sleep(1500);
      else throw new Stop(['disconnected', 'busy', 'forum_cursor_invalid'].includes(data.state) ? data.state : 'unreadable');
    }
  }

  async function topics(run, scope) {
    const found = new Map();
    let cursor = null;
    for (let pages = 0; pages < topicPageLimit; pages++) {
      const forum = await page(run, 'forumtopics', { cursor, ...(scope && { scope }) });
      for (const topic of forum.topics) found.set(topic.id, topic);
      cursor = forum.next;
      if (cursor === null) return [...found.values()];
    }
    throw new Stop('incomplete');
  }

  async function posts(run, topicId, limit) {
    const found = new Map();
    let cursor = null;
    let restarted = false;
    for (let pages = 0; pages < limit; pages++) {
      let forum;
      try {
        forum = await page(run, 'forumpage', { topicId, cursor });
      } catch (error) {
        if (error.reason !== 'forum_cursor_invalid' || restarted) throw error;
        restarted = true;
        found.clear();
        cursor = null;
        pages = -1;
        continue;
      }
      for (const post of forum.posts) found.set(post.id, post);
      run.read += forum.posts.length;
      cursor = forum.next;
      if (cursor === null) return [...found.values()];
    }
    throw new Stop('limit');
  }

  async function prepare(run, { letter, reference: markdown, fansubs }) {
    registerFansubs(fansubs);
    const reference = filenameReference(markdown);
    if (!reference.count) throw new Stop('reference');
    const index = await topics(run);
    const requests = index.filter(topic => !topic.hidden && topic.title.normalize('NFKC').trim().toLowerCase() === 'requests');
    const source = requests.find(topic => topic.id === 1) ?? (requests.length === 1 ? requests[0] : undefined);
    if (!source) throw new Stop('requests');
    const { current, replacement } = letterRebuildTopics(letter, index, source.id);

    // Two topics with the letter's name are fine while only one of them holds publications.
    let topic = current.topic;
    let currentPosts = [];
    if (current.candidates) {
      const candidates = [...current.candidates].sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)) || a.id - b.id);
      for (const candidate of candidates) {
        const found = await posts(run, candidate.id, rebuildLetterPageLimit);
        if (found.length && currentPosts.length) throw new Stop('multiple');
        if (found.length || !topic) {
          topic = candidate;
          currentPosts = found;
        }
      }
    } else if (topic) currentPosts = await posts(run, topic.id, rebuildLetterPageLimit);
    const currentState = current.candidates ? topic.closed ? 'closed' : 'found' : current.state;

    const intakePosts = await posts(run, source.id, requestsPageLimit);
    const { groups, unordered } = recognizeTelegramTopic(intakePosts, reference);
    const hasRequests = groups.some(group => group.posts.length && forumTitleLetter(group.title) === letter);
    if (!hasRequests && !currentPosts.length) throw new Stop('nothing');
    if (currentPosts.length > rebuildLimit) throw new Stop('limit');
    const preserve = !hasRequests;
    const plan = planLetterRebuild({ letter, currentPosts, intakeWorks: groups, intakePosts, reference, complete: true,
      unorderedIntake: unordered });

    const useReplacement = currentPosts.length > 0 || ['missing', 'closed'].includes(currentState);
    const direct = hasRequests && !currentPosts.length && currentState === 'found';
    const target = useReplacement ? replacement.state === 'found' ? replacement.topic : undefined : direct ? topic : undefined;
    let backup;
    if (target || useReplacement) {
      const found = alphabeticDestination(letter, await topics(run, 'backup'));
      if (found.state === 'found') backup = found.topic;
    }
    const occupied = useReplacement && target ? (await page(run, 'forumpage', { topicId: target.id, cursor: null })).posts.length > 0 : false;

    const publications = preserve ? [] : publicationPlan(plan, [...intakePosts, ...currentPosts], new Map(), reference);
    const coverIds = plan.groups.filter(group => group.header && group.posts.length)
      .flatMap(group => [group.header, group.nextHeader].filter(Boolean).map(header => header.id));
    const reason = !preserve && !plan.ids.length ? 'review' :
      !plan.order.length ? 'empty' :
      plan.order.length + plan.excludeIds.length > rebuildLimit ? 'limit' :
      plan.checks.protectedGroups || currentPosts.some(post => post.protected) ? 'protected' :
      !target ? 'destination' :
      !backup ? 'backup' : undefined;
    const selection = reason ? undefined : organizationInput('rebuildpreview', {
      currentTopicId: direct ? null : topic?.id ?? null, replacementTopicId: target.id,
      ...(direct && { useCurrentTopic: true }), sourceTopicId: source.id, backupTopicId: backup.id,
      letter, beforeId: null, ids: plan.ids, order: plan.order,
      ...(coverIds.length && { coverIds }), ...(plan.blockIds.length && { blockIds: plan.blockIds }),
      ...(plan.excludeIds.length && { excludeIds: plan.excludeIds }), ...(publications.length && { publications }),
    });

    const list = values => values.slice(0, listLimit).map(value => String(value).slice(0, 200));
    const named = post => '#' + post.id + ' ' + (post.filename || '(sem nome)');
    const notes = [
      ['Permanecem na origem', plan.excluded.map(item => item.title)],
      ['Álbuns mantidos em Requests', plan.heldAlbums.map(item => item.ids.map(id => '#' + id).join(', '))],
      ['Capas e legendas a conferir', plan.heldHeaders.map(item => '#' + item.id + ' ' + item.title)],
      ['Respostas mantidas na origem', plan.heldReplies.map(item => '#' + item.id + ' responde a #' + item.parentId)],
      ['Arquivos sem título reconhecível', plan.unassignedPosts.map(named)],
    ].filter(([, entries]) => entries.length).map(([title, entries]) => ({ title, total: entries.length, entries: list(entries) }));
    return {
      ...(reason ? { reason } : selection ? { selection } : { reason: 'invalid' }),
      // Not a stop: the check reads the destination, and rewrites it only with the owner's authorization.
      ...(occupied && { occupied }),
      source: { id: source.id, title: source.title },
      ...(topic && { current: { id: topic.id, title: topic.title } }),
      ...(target && { target: { id: target.id, title: target.title } }),
      ...(backup && { backup: { id: backup.id, title: backup.title } }),
      counts: { publications: plan.order.length, fromRequests: plan.ids.length, inTopic: currentPosts.length,
        names: publications.filter(item => item.kind === 'name').length },
      works: plan.groups.slice(0, rebuildLimit).map(group => ({ title: String(group.title).slice(0, 200),
        ...(Number.isInteger(group.season) && { season: group.season }), files: group.posts.length,
        cover: Boolean(group.header), fromRequests: group.origin === 'intake' })),
      notes,
    };
  }

  function status() {
    if (!job) return { state: 'rebuild_prepare_idle' };
    const { letter, phase, read: count, retryAt, result } = job;
    return { state: 'rebuild_prepare', preparation: { letter, phase, read: count, ...(retryAt && { retryAt }), ...result } };
  }

  return {
    status,
    // One preparation at a time: asking again for the same letter while it reads only reports it.
    start(input) {
      if (job?.phase === 'reading') return job.letter === input.letter ? status() : { state: 'rebuild_prepare_conflict' };
      const run = job = { letter: input.letter, phase: 'reading', read: 0, started: now() };
      run.done = prepare(run, input).then(result => {
        run.result = result;
        run.phase = result.reason ? 'blocked' : 'ready';
      }, error => {
        if (!(error instanceof Stop)) console.warn('[rhea-telegram] letter preparation failed', { name: error?.name });
        run.result = { reason: error instanceof Stop ? error.reason : 'failed' };
        run.phase = 'blocked';
      }).finally(() => { delete run.retryAt; });
      return status();
    },
    settled: () => job?.done,
  };
}
