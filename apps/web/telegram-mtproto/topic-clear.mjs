// Empties one library topic, and only when every publication in it has a copy in the backup group. A topic that
// was reconstructed elsewhere also needs every publication in the corrected topic; it can then be removed, and
// the corrected topic takes its "Letter X" name.
import { createHash, randomBytes } from 'node:crypto';
import { Api } from 'teleproto';
import { forumLetters, letterTopicTitle } from '../src/rhea/library/forum-contract.mjs';
import { alphabeticDestination } from '../src/rhea/library/anime-enrichment.mjs';
import { MirrorPreflightError, removeMessages, topicPublications } from './mirror-messages.mjs';

export const topicLetter = title => [...forumLetters].find(letter =>
  title === letterTopicTitle(letter) || title === letterTopicTitle(letter, true));

const fileKey = post => post.media?.document ? post.media.document.id.toString() + ':' + Number(post.media.document.size) : null;
const photoKey = post => post.media?.photo?.id?.toString() ?? null;
// A generated cover is a new photo in each destination, so its first caption line identifies the work.
const heading = post => (post.message ?? '').split('\n', 1)[0]
  .replace(/\s+\[(?:tamanho indisponível|\d+(?:[.,]\d+)?\s*(?:[KMGT]i?B|bytes)(?: parcial)?)\]\s*$/iu, '').trim();
const textOnly = post => !post.media || ['MessageMediaEmpty', 'MessageMediaWebPage'].includes(post.media.className);
const label = post => (post.media?.document?.attributes
  ?.find(attribute => attribute.className === 'DocumentAttributeFilename')?.fileName ||
  heading(post) || 'Publicação ' + post.id).slice(0, 120);

export function uncopied(posts, copies) {
  const files = new Set(copies.map(fileKey).filter(Boolean));
  const photos = new Set(copies.map(photoKey).filter(Boolean));
  const covers = new Set(copies.filter(photoKey).map(heading).filter(Boolean));
  const texts = new Set(copies.filter(textOnly).map(post => post.message));
  return posts.filter(post => {
    if (post.media?.document) return !files.has(fileKey(post));
    if (post.media?.photo) return !photos.has(photoKey(post)) && !covers.has(heading(post));
    return !textOnly(post) || !texts.has(post.message);
  });
}

export function clearPlan(posts, copies, replacement) {
  const identity = post => [post.id, fileKey(post) ?? photoKey(post) ?? post.message];
  return {
    ids: posts.map(post => post.id),
    files: posts.filter(post => post.media?.document).length,
    missing: uncopied(posts, copies).map(label),
    // Covers and notes are rewritten by a reconstruction, so the corrected topic is compared file by file.
    absent: replacement ? uncopied(posts.filter(post => post.media?.document), replacement).map(label) : [],
    evidence: createHash('sha256').update(JSON.stringify([posts.map(identity), copies.map(identity),
      replacement?.map(identity) ?? null])).digest('hex'),
  };
}

const listTopics = async (invoke, peer) => {
  const topics = [];
  let offset = { date: 0, id: 0, topic: 0 };
  for (let page = 0; page < 20; page++) {
    const result = await invoke(new Api.messages.GetForumTopics({ peer, offsetDate: offset.date, offsetId: offset.id,
      offsetTopic: offset.topic, limit: 100 }));
    const rows = result.topics ?? [];
    topics.push(...rows.filter(topic => topic.className === 'ForumTopic'));
    const last = rows.at(-1);
    if (rows.length < 100 || !last || last.id === offset.topic) return topics;
    offset = { date: result.messages?.find(message => message.id === last.topMessage)?.date ?? 0,
      id: last.topMessage ?? 0, topic: last.id };
  }
  return null;
};

// Reads the titular topic, its backup and, for an older topic, the corrected one. Nothing is written until
// `remove` or `promote` is called.
export async function libraryTopic({ invoke, privateChat, peerFor, forum, backupForum, topicId, rebuiltFor }) {
  const open = async scope => {
    const chat = await privateChat(scope, { refresh: true });
    return chat?.megagroup && chat.forum && !chat.broadcast ? chat : null;
  };
  const chat = await open(forum);
  const backup = chat && await open(backupForum);
  if (!chat || !backup) return { blocked: 'unavailable' };
  if (!(chat.creator || chat.adminRights?.deleteMessages)) return { blocked: 'permission' };
  const titled = async (peer, id) => (await invoke(new Api.messages.GetForumTopicsByID({ peer, topics: [id] })))
    .topics?.find(topic => topic.className === 'ForumTopic' && topic.id === id);
  const peer = peerFor(chat);
  const entry = await titled(peer, topicId);
  const letter = entry && topicLetter(entry.title);
  if (!letter) return { blocked: 'not_letter' };
  const rebuilt = await rebuiltFor(letter);
  if (!rebuilt?.backupTopicId) return { blocked: 'no_rebuild' };
  const copy = await titled(peerFor(backup), rebuilt.backupTopicId);
  if (copy?.title !== letterTopicTitle(letter)) return { blocked: 'backup_missing' };
  const older = topicId !== rebuilt.replacementTopicId;
  const corrected = older ? await titled(peer, rebuilt.replacementTopicId) : undefined;
  if (older && topicLetter(corrected?.title) !== letter) return { blocked: 'replacement_missing' };
  try {
    const posts = await topicPublications(invoke, peer, topicId);
    const copies = await topicPublications(invoke, peerFor(backup), rebuilt.backupTopicId);
    const replacement = older ? await topicPublications(invoke, peer, rebuilt.replacementTopicId) : undefined;
    // Only the topic still named "Letter X" hands its name over, and only while the corrected one says [NEW].
    const promotable = older && entry.title === letterTopicTitle(letter) && corrected.title === letterTopicTitle(letter, true) &&
      Boolean(chat.creator || chat.adminRights?.manageTopics);
    return {
      letter, title: entry.title, posts, copies, replacement, promotable,
      ...(older && { corrected: { id: corrected.id, title: corrected.title } }),
      remove: ids => removeMessages(invoke, chat, ids),
      // Removes the emptied topic and renames the corrected one. A second "Letter X" topic with publications
      // keeps its place, and then the corrected topic keeps "[NEW]" so no two topics share the name.
      async promote() {
        const discard = async id => {
          let result;
          do {
            result = await invoke(new Api.messages.DeleteTopicHistory({ peer, topMsgId: id }), { maxRetryCount: 0 });
          } while (result?.offset > 0);
        };
        const topics = await listTopics(invoke, peer);
        if (!topics || (await topicPublications(invoke, peer, topicId)).length) return false;
        const namesakes = topics.filter(topic => topic.id !== topicId && topic.title === letterTopicTitle(letter));
        await discard(topicId);
        for (const topic of namesakes) {
          if ((await topicPublications(invoke, peer, topic.id)).length) return false;
          await discard(topic.id);
        }
        await invoke(new Api.messages.EditForumTopic({ peer, topicId: corrected.id, title: letterTopicTitle(letter) }),
          { maxRetryCount: 0 });
        return (await titled(peer, corrected.id))?.title === letterTopicTitle(letter);
      },
    };
  } catch (error) {
    if (error instanceof MirrorPreflightError) return { blocked: 'history' };
    throw error;
  }
}

// Copies files into the untouched titular topic. Every file must get its new post id back, or the copy is not
// counted as done; asking again reads the topics first, so what already arrived is not sent twice.
// A batch never ends inside an album: one member sent alone would no longer be a valid source.
export function albumBatches(posts, size = 100) {
  const batches = [];
  for (let start = 0; start < posts.length;) {
    let end = Math.min(start + size, posts.length);
    while (end < posts.length && end > start + 1 && posts[end].album && posts[end].album === posts[end - 1].album) end--;
    batches.push(posts.slice(start, end).map(post => post.id));
    start = end;
  }
  return batches;
}

async function keepFiles({ invoke, fromPeer, toPeer, topicId, posts, signal }) {
  for (const batch of albumBatches(posts)) {
    signal?.throwIfAborted();
    const randomId = batch.map(() => randomBytes(8).readBigInt64LE());
    const result = await invoke(new Api.messages.ForwardMessages({ fromPeer, toPeer, id: batch, randomId,
      ...(topicId > 1 && { topMsgId: topicId }), dropAuthor: true, silent: true }), { maxRetryCount: 1 });
    const sent = result.updates?.filter(update => update.className === 'UpdateMessageID').length;
    if (sent !== batch.length) return false;
  }
  return true;
}

// The destinations of a letter that already hold publications, each judged against what stays untouched in the
// titular group: the current letter topic and the selected Requests posts. A file is only "safe" to delete when it
// is still there. Covers and notes are rewritten by the reconstruction, so the comparison is file by file.
export async function rewriteTargets({ invoke, privateChat, peerFor, forum, backupForum, selection }) {
  const open = async scope => {
    const chat = await privateChat(scope, { refresh: true });
    return chat?.megagroup && chat.forum && !chat.broadcast ? chat : null;
  };
  const chat = await open(forum);
  const backup = selection.backupTopicId === undefined ? null : await open(backupForum);
  if (!chat || (selection.backupTopicId !== undefined && !backup)) return { blocked: 'unavailable' };
  const { letter, currentTopicId, sourceTopicId, replacementTopicId, backupTopicId, useCurrentTopic, repairOfTopicId } = selection;
  // A repaired copy and a destination that is also a source are never emptied.
  if (repairOfTopicId || [currentTopicId, sourceTopicId].includes(replacementTopicId)) return { blocked: 'not_clearable' };
  const sides = [
    { group: 'main', chat, scope: forum, topicId: replacementTopicId, role: useCurrentTopic ? 'letter' : 'replacement' },
    ...(backup ? [{ group: 'backup', chat: backup, scope: backupForum, topicId: backupTopicId, role: 'letter' }] : []),
  ];
  try {
    const kept = currentTopicId ? await topicPublications(invoke, peerFor(chat), currentTopicId) : [];
    const input = new Api.InputChannel({ channelId: chat.id, accessHash: chat.accessHash });
    for (let offset = 0; offset < selection.ids.length; offset += 100) {
      const result = await invoke(new Api.channels.GetMessages({ channel: input,
        id: selection.ids.slice(offset, offset + 100).map(id => new Api.InputMessageID({ id })) }));
      kept.push(...(result.messages ?? []).filter(message => message.className === 'Message'));
    }
    const files = new Set(kept.map(fileKey).filter(Boolean));
    const targets = [];
    for (const side of sides) {
      const peer = peerFor(side.chat);
      const topic = (await invoke(new Api.messages.GetForumTopicsByID({ peer, topics: [side.topicId] })))
        .topics?.find(item => item.className === 'ForumTopic' && item.id === side.topicId);
      // The same names the reconstruction accepts for this destination.
      if (!topic || alphabeticDestination(letter, [{ ...topic, closed: false }], undefined, side.role).state !== 'found') {
        return { blocked: 'topic_name' };
      }
      const posts = await topicPublications(invoke, peer, side.topicId);
      if (!posts.length) continue;
      const lost = posts.filter(post => post.media?.document && !files.has(fileKey(post)));
      targets.push({
        group: side.group, title: topic.title, topicId: side.topicId, channelId: side.scope.channelId,
        total: posts.length, files: posts.filter(post => post.media?.document).length,
        missing: lost.map(label), ids: posts.map(post => post.id),
        peer, lost: lost.map(post => ({ id: post.id, file: fileKey(post), album: post.groupedId?.toString() }))
          .sort((a, b) => a.id - b.id),
        allowed: Boolean(side.chat.creator || side.chat.adminRights?.deleteMessages),
        remove: ids => removeMessages(invoke, side.chat, ids),
      });
    }
    // Without a current letter topic there is nowhere untouched to keep a copy.
    const keep = currentTopicId ? async signal => {
      const kept = new Set();
      for (const target of targets) {
        // The same file missing from both destinations is copied once.
        const posts = target.lost.filter(post => !kept.has(post.file) && kept.add(post.file));
        if (!await keepFiles({ invoke, fromPeer: target.peer, toPeer: peerFor(chat), topicId: currentTopicId, posts, signal })) {
          return null;
        }
      }
      return kept.size;
    } : undefined;
    return { targets, ...(keep && { keep }) };
  } catch (error) {
    if (error instanceof MirrorPreflightError) return { blocked: 'history' };
    throw error;
  }
}
