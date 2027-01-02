import { createHash } from 'node:crypto';
import { Api } from 'teleproto';
import { alphabeticDestination } from '../src/rhea/library/anime-enrichment.mjs';
import { letterTopicTitle, repairTopicSuffix } from '../src/rhea/library/forum-contract.mjs';
import { forumReader, forumPost } from './forum.mjs';
import { MirrorPreflightError, removeMessages, topicPublications } from './mirror-messages.mjs';
import { filenameReference } from '../src/rhea/library/forum-names.mjs';
import { verifyRebuiltTopic } from '../src/rhea/library/topic-verification.mjs';

const maxTopicPages = 20;
const maxLetterTopics = 12;
const archive = / \[(?:OLD|PREVIOUS [1-9][0-9]*)\]$/iu;

export function belongsToLetter(letter, topic) {
  // Only labels of this letter enter the review, including drafts and archives.
  const title = topic.title?.trim().replace(archive, '').replace(repairTopicSuffix, '');
  if (!title || topic.id <= 1) return false;
  const row = { ...topic, title, hidden: false, closed: false };
  return ['letter', 'replacement'].some(role =>
    alphabeticDestination(letter, [row], undefined, role).state === 'found');
}

// A second source for the letter's own topics: title searches that each fit in a page and together miss none of
// the topics already seen. Topics they add join the review. A finished letter is titled with the letter alone.
async function confirmLetter(invoke, peer, letter, rows) {
  const limit = 100;
  const found = new Map();
  for (const q of [letterTopicTitle(letter), letter]) {
    const result = await invoke(new Api.messages.GetForumTopics({ peer, q,
      offsetDate: 0, offsetId: 0, offsetTopic: 0, limit }));
    if (!Array.isArray(result.topics) || result.topics.length >= limit) return false;
    for (const topic of result.topics) {
      if (topic.className === 'ForumTopic' && belongsToLetter(letter, topic)) found.set(topic.id, topic);
    }
  }
  if (!found.size || [...rows.keys()].some(id => !found.has(id))) return false;
  for (const [id, topic] of found) if (!rows.has(id)) rows.set(id, topic);
  return true;
}

function identity(post) {
  const document = post.media?.document;
  return [document?.id?.toString(), document?.size?.toString(), post.media?.photo?.id?.toString(),
    post.media?.className, post.message, post.entities?.map(entity => entity.toJSON?.() ?? entity),
    post.replyTo?.replyToMsgId, post.groupedId?.toString()];
}

const snapshot = posts => posts.map(post => [post.id, identity(post)]);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const mediaKey = post => {
  const document = post.media?.document;
  return document?.id != null && document?.size != null ? document.id.toString() + ':' + document.size.toString() : null;
};

function compareFiles(sides, active) {
  const locations = new Map();
  const present = { main: new Set(), backup: new Set() };
  let unidentified = false;
  for (const side of sides) {
    for (const row of side.topics) {
      for (const post of row.posts) {
        const file = forumPost(post, false, row.topic.id);
        if (file.kind !== 'document') continue;
        const key = mediaKey(post);
        if (!key) { unidentified = true; continue; }
        if (active[side.group] === row) present[side.group].add(key);
        if (!locations.has(key)) locations.set(key, { group: side.group, channelId: side.channelId,
          topicId: row.topic.id, postId: post.id, filename: file.filename || '' });
      }
    }
  }
  let missingMain = 0;
  let missingBackup = 0;
  const examples = [];
  for (const [key, location] of locations) {
    const main = !present.main.has(key);
    const backup = !present.backup.has(key);
    missingMain += Number(main);
    missingBackup += Number(backup);
    if ((main || backup) && examples.length < 40) examples.push({ ...location, main, backup });
  }
  return { missingMain, missingBackup, examples, unidentified };
}

// A rebuild rewrites every cover caption, so the old post is never an exact copy again. It still counts as
// replaced when it is only a title with an optional size and both destinations have a cover headed by that
// title. The new cover may carry a sheet under it. Anything else in the old caption (notes, links, more lines)
// keeps the exact-copy rule.
const captionSize = /\s*\[\s*\d+(?:[.,]\d+)?\s*(?:[KMGT]i?B|bytes)\s*\]$/iu;
const plainMarks = new Set(['MessageEntityBold', 'MessageEntityItalic']);
const maxReplacedCovers = 500;

const headingLine = post => (post.message ?? '').trim().split('\n')[0].trim();
const titleKey = line => line.replace(captionSize, '').normalize('NFKC').toLowerCase().replace(/[:*]/gu, ' ')
  .replace(/\s+/gu, ' ').trim() || null;

// The title of an old cover that holds nothing but that title.
function bareTitle(post) {
  const text = (post.message ?? '').trim();
  if (!post.media?.photo || text.includes('\n') ||
      post.entities?.some(entity => !plainMarks.has(entity.className))) return null;
  return titleKey(text);
}

const coversByTitle = row => new Map(row.posts.flatMap(post => {
  const line = headingLine(post);
  const title = post.media?.photo && titleKey(line);
  return title ? [[title, line]] : [];
}));

// The title of an older generated sheet, which a rebuild writes again.
function sheetTitle(post) {
  const text = (post.message ?? '').trim();
  return post.media?.photo && /\n\s*\nFicha técnica · /u.test(text) ? titleKey(headingLine(post)) : null;
}

// A rebuilt film may gain "Movie" or "(Movie)" in its title. The exact title wins when both exist.
const withoutMovie = title => title.replace(/\(movie\)|\bmovie\b/gu, ' ').replace(/\s+/gu, ' ').trim();
const coverFor = (covers, title) => covers.get(title) ??
  [...covers].find(([key]) => /\bmovie\b/u.test(key) && withoutMovie(key) === title)?.[1];

const issueExamples = 12;

// What the owner has to fix in one topic. A file posted twice is reported here; it is never removed by a review.
function topicIssues(letter, row, reference) {
  const posts = row.posts.map(post => forumPost(post, false, row.topic.id));
  const { issues } = verifyRebuiltTopic({ letter, posts, reference });
  const seen = new Set();
  const duplicate = [];
  for (const [index, post] of row.posts.entries()) {
    const key = posts[index].kind === 'document' && mediaKey(post);
    if (!key) continue;
    if (seen.has(key)) duplicate.push(posts[index].filename);
    seen.add(key);
  }
  return Object.entries({ ...issues, duplicate }).filter(([, list]) => list.length).map(([kind, list]) =>
    ({ kind, total: list.length, examples: list.slice(0, issueExamples).map(value => String(value ?? '').slice(0, 256)) }));
}

// Both groups already carry the final names: the main group holds only the letter, and anything else in the backup
// is archived.
const finishedNames = (main, backup, letter) => main.topics.length === 1 && main.topics[0].topic.title === letter &&
  backup.topics.filter(row => row.topic.title === letter).length === 1 &&
  backup.topics.every(row => row.topic.title === letter || row.topic.title === letter + ' [OLD]');

// Only identifiers already recorded for both destinations can be promoted.
const matchesReceipt = (posts, copies, total) => posts.length === total && copies?.length === total &&
  posts.every((post, index) => copies[index].destinationId === post.id);

export async function reviewLetterTopics({ invoke, privateChat, peerFor, config, letter, markdown, record }) {
  const blocked = reason => ({ letter, reason, topics: [] });
  const channels = [config.forum, config.backupForum];
  if (channels.some(scope => !scope?.channelId) || channels[0].channelId === channels[1].channelId) return blocked('unavailable');
  const sides = [];
  try {
    for (const [index, scope] of channels.entries()) {
      const chat = await privateChat(scope, { refresh: true });
      if (!chat?.megagroup || !chat.forum || chat.broadcast || chat.id?.toString() !== scope.channelId) return blocked('unavailable');
      const peer = peerFor(chat);
      let expected;
      // `moved`: the directory changed while it was read. `doubt`: Telegram's paging or total does not add up.
      let moved = false;
      let doubt = false;
      const read = forumReader({ ...config, forum: scope }, {
        async topics(offset, limit) {
          const result = await invoke(new Api.messages.GetForumTopics({ peer, offsetDate: offset.date,
            offsetId: offset.id, offsetTopic: offset.topic, limit }));
          if (!Number.isInteger(result.count) || (expected !== undefined && result.count !== expected)) moved = true;
          expected ??= result.count;
          return result;
        },
      });
      const listed = new Set();
      const rows = new Map();
      let cursor = null;
      for (let page = 0; page < maxTopicPages; page++) {
        const result = await read('forumtopics', { cursor });
        if (result.state !== 'forum_topics') { doubt = true; break; }
        for (const topic of result.forum.topics) {
          if (listed.has(topic.id)) { doubt = true; continue; }
          listed.add(topic.id);
          if (belongsToLetter(letter, topic)) rows.set(topic.id, topic);
        }
        cursor = result.forum.next;
        if (cursor === null) break;
      }
      // Telegram's total can leave the General topic (#1) out while listing it.
      const total = listed.has(1) && listed.size === expected + 1 ? listed.size - 1 : listed.size;
      if (total > expected) moved = true;
      if (cursor !== null || total !== expected) doubt = true;
      const selectedId = index === 0 ? record?.selection.replacementTopicId : record?.selection.backupTopicId;
      if (selectedId && !rows.has(selectedId)) {
        doubt = true;
        const selected = await invoke(new Api.messages.GetForumTopicsByID({ peer, topics: [selectedId] }));
        const topic = selected?.topics?.find(item => item.className === 'ForumTopic' && item.id === selectedId);
        if (topic && belongsToLetter(letter, topic)) rows.set(topic.id, topic);
      }
      // Telegram may overstate the total after topics are removed. Only this letter's topics matter here, so a
      // title search answering with all of them settles it.
      const incomplete = moved || (doubt && !await confirmLetter(invoke, peer, letter, rows));
      if (doubt || moved) {
        console.info('[rhea-telegram] letter review directory', { listed: listed.size, expected, moved, incomplete });
      }
      if (rows.size > maxLetterTopics) return blocked('history');
      const group = index === 0 ? 'main' : 'backup';
      const topics = [];
      for (const topic of [...rows.values()].sort((a, b) => a.id - b.id)) {
        if (topic.hidden) { topics.push({ topic, posts: [], unread: true }); continue; }
        try {
          const posts = (await topicPublications(invoke, peer, topic.id)).sort((a, b) => a.id - b.id);
          if (posts.some(post => post.peerId?.channelId?.toString() !== scope.channelId ||
            (post.replyTo?.replyToTopId ?? post.replyTo?.replyToMsgId) !== topic.id)) {
            topics.push({ topic, posts: [], unread: true });
          } else topics.push({ topic, posts });
        } catch (error) {
          if (!(error instanceof MirrorPreflightError)) throw error;
          topics.push({ topic, posts: [], unread: true });
        }
      }
      sides.push({ group, chat, peer, topics, incomplete, channelId: scope.channelId });
    }
  } catch (error) {
    if (error instanceof MirrorPreflightError) return blocked('history');
    throw error;
  }

  const [main, backup] = sides;
  const local = main.topics.find(row => row.topic.id === record?.selection.replacementTopicId);
  const copy = backup.topics.find(row => row.topic.id === record?.selection.backupTopicId);
  const topics = sides.flatMap(side => side.topics.map(row => ({ group: side.group, id: row.topic.id,
    title: row.topic.title, total: row.posts.length, selected: row === local || row === copy,
    ...(row.unread && { unread: true }) })));
  const fallback = (side, roles) => {
    const candidates = side.topics.map(row => row.topic);
    const match = roles.map(role => alphabeticDestination(letter, candidates, undefined, role))
      .find(result => result.state === 'found');
    return side.topics.find(row => row.topic === match?.topic);
  };
  const baselineMain = local ?? fallback(main, ['replacement', 'letter']);
  const baselineBackup = copy ?? fallback(backup, ['letter', 'replacement']);
  const comparison = baselineMain && baselineBackup && !baselineMain.unread && !baselineBackup.unread ?
    compareFiles(sides, { main: baselineMain, backup: baselineBackup }) : undefined;
  const reference = filenameReference(markdown ?? '');
  const issues = reference.count ? [['main', baselineMain], ['backup', baselineBackup]].flatMap(([group, row]) =>
    row && !row.unread && row.posts.length ?
      topicIssues(letter, row, reference).map(issue => ({ group, topicId: row.topic.id, ...issue })) : []) : [];
  const report = { letter, topics, ...(comparison && { comparison }), ...(issues.length && { issues }) };
  if (sides.some(side => side.incomplete) || topics.some(topic => topic.unread)) return { ...report, reason: 'history' };
  // A finished letter may have been edited by hand since its copy, so the receipt no longer describes it. While
  // both groups hold the same files there is nothing to organize, and a rewrite must not be suggested.
  if (finishedNames(main, backup, letter) && comparison && !comparison.missingMain && !comparison.missingBackup &&
      !comparison.unidentified) {
    return { ...report, coverage: 'updated', reason: 'settled' };
  }
  if ((!local || !copy) && topics.some(topic => repairTopicSuffix.test(topic.title))) return { ...report, reason: 'draft' };
  if (!local || !copy || !Number.isInteger(record.total) || record.total < 1) return { ...report, reason: 'receipt' };
  if (!matchesReceipt(local.posts, record.localCopies, record.total) ||
      !matchesReceipt(copy.posts, record.copies, record.total)) return { ...report, reason: 'copies' };
  const filesInOrder = row => row.posts.filter(post => post.media?.document).map(mediaKey);
  const localOrder = filesInOrder(local);
  if (localOrder.some(key => !key) || digest(localOrder) !== digest(filesInOrder(copy))) {
    return { ...report, reason: 'copies' };
  }

  if (!reference.count) return { ...report, reason: 'reference' };
  for (const row of [local, copy]) {
    const posts = row.posts.map(post => forumPost(post, false, row.topic.id));
    if (!verifyRebuiltTopic({ letter, posts, reference }).settled) return { ...report, reason: 'content' };
  }
  if (comparison.missingMain || comparison.missingBackup || comparison.unidentified) return { ...report, reason: 'unique' };
  const oldMain = main.topics.filter(row => row !== local);
  const oldBackup = backup.topics.filter(row => row !== copy);
  const localFiles = new Set(local.posts.map(mediaKey).filter(Boolean));
  const backupFiles = new Set(copy.posts.map(mediaKey).filter(Boolean));
  // A rewritten cover or note may have changed. Keep the original unless
  // its exact content is still present somewhere in the backup group.
  const backups = new Set(backup.topics.flatMap(row => row.posts.filter(post => !mediaKey(post))
    .map(post => digest(identity(post).slice(0, 6)))));
  const localCovers = coversByTitle(local);
  const backupCovers = coversByTitle(copy);
  const replaced = [];
  for (const row of oldMain) {
    for (const post of row.posts) {
      const key = mediaKey(post);
      // Identifiers only: which publication keeps the old topics.
      const kept = () => {
        console.info('[rhea-telegram] letter review keeps', { letter, topicId: row.topic.id, postId: post.id });
        return { ...report, reason: 'unique' };
      };
      if (key) {
        if (!localFiles.has(key) || !backupFiles.has(key)) return kept();
        continue;
      }
      if (backups.has(digest(identity(post).slice(0, 6)))) continue;
      const title = bareTitle(post) ?? sheetTitle(post);
      if (!title || !coverFor(localCovers, title) || !coverFor(backupCovers, title) ||
          replaced.length >= maxReplacedCovers) {
        return kept();
      }
      replaced.push({ old: headingLine(post).slice(0, 200), next: coverFor(localCovers, title).slice(0, 200) });
    }
  }
  // The owner sees these before approving, and the approval counts them.
  if (replaced.length) report.replaced = replaced;
  report.coverage = local.topic.title === letter && copy.topic.title === letter ? 'updated' : 'complete';
  if (main.topics.some(row => row !== local || row.topic.title !== letter) ||
      backup.topics.some(row => row.topic.title !== (row === copy ? letter : letter + ' [OLD]'))) {
    if (sides.some(side => !(side.chat.creator || side.chat.adminRights?.manageTopics)) ||
        (oldMain.length && !(main.chat.creator || main.chat.adminRights?.deleteMessages))) {
      return { ...report, reason: 'permission' };
    }
  } else return { ...report, reason: 'settled' };

  const evidence = digest([record.evidence, sides.map(side => [side.channelId, side.topics.map(row =>
    [row.topic.id, row.topic.title, Boolean(row.topic.closed), snapshot(row.posts)])])]);
  async function edit(side, row, title, closed) {
    if (row.topic.title === title && closed === undefined) return true;
    try {
      // Telegram refuses a change that closes a topic and sets anything else (TOPIC_CLOSE_SEPARATELY).
      await invoke(new Api.messages.EditForumTopic({ peer: side.peer, topicId: row.topic.id,
        ...(closed === undefined ? { title } : { closed }) }), { maxRetryCount: 0 });
      const reply = await invoke(new Api.messages.GetForumTopicsByID({ peer: side.peer, topics: [row.topic.id] }));
      return reply.topics?.some(value => value.className === 'ForumTopic' && value.id === row.topic.id &&
        value.title === title && (closed === undefined || Boolean(value.closed) === closed));
    } catch {
      return false;
    }
  }

  return { ...report, evidence, async apply() {
    let removed = 0;
    const result = state => ({ state, removed, total: oldMain.length });
    const partial = () => result('rebuild_letter_partial');
    // No deletion takes place until every backup title is confirmed.
    for (const row of oldBackup) {
      if (!await edit(backup, row, letter + ' [OLD]')) return partial();
    }
    if (!await edit(backup, copy, letter) || !await edit(main, local, letter)) return partial();
    if (oldMain.length) {
      // Writes made outside the reader can invalidate the evidence while the topics are renamed.
      for (const [side, rows] of [[main, [local]], [backup, backup.topics]]) {
        for (const row of rows) {
          try {
            const posts = (await topicPublications(invoke, side.peer, row.topic.id)).sort((a, b) => a.id - b.id);
            if (digest(snapshot(posts)) !== digest(snapshot(row.posts))) return partial();
          } catch {
            return partial();
          }
        }
      }
    }
    for (const row of oldMain) {
      try {
        if (!row.topic.closed && !await edit(main, row, row.topic.title, true)) return partial();
        const read = async () => (await topicPublications(invoke, main.peer, row.topic.id)).sort((a, b) => a.id - b.id);
        if (digest(snapshot(await read())) !== digest(snapshot(row.posts))) return partial();
        for (let offset = 0; offset < row.posts.length; offset += 100) {
          const ids = row.posts.slice(offset, offset + 100).map(post => post.id);
          if (await removeMessages(invoke, main.chat, ids) !== ids.length) return partial();
        }
        if ((await read()).length) return partial();
        const deleted = await invoke(new Api.messages.DeleteTopicHistory({ peer: main.peer, topMsgId: row.topic.id }),
          { maxRetryCount: 0 });
        if (deleted?.offset !== 0) return partial();
        const reply = await invoke(new Api.messages.GetForumTopicsByID({ peer: main.peer, topics: [row.topic.id] }));
        if (!Array.isArray(reply.topics) || reply.topics.some(value => value.className === 'ForumTopic' && value.id === row.topic.id)) {
          return partial();
        }
        removed++;
      } catch {
        return partial();
      }
    }
    return result('rebuild_letter_done');
  } };
}
