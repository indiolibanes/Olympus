// Empties one library topic, and only when every publication in it has a copy in the backup group. A topic that
// was reconstructed elsewhere also needs every publication in the corrected topic; it can then be removed, and
// the corrected topic takes its "Letter X" name.
import { createHash } from 'node:crypto';
import { Api } from 'teleproto';
import { forumLetters, letterTopicTitle } from '../src/rhea/library/forum-contract.mjs';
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
