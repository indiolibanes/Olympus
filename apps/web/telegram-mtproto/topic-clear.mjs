// Empties one library topic, and only when every publication in it has a copy in the backup group.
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

export function clearPlan(posts, copies) {
  const identity = post => [post.id, fileKey(post) ?? photoKey(post) ?? post.message];
  return {
    ids: posts.map(post => post.id),
    files: posts.filter(post => post.media?.document).length,
    missing: uncopied(posts, copies).map(label),
    evidence: createHash('sha256').update(JSON.stringify([posts.map(identity), copies.map(identity)])).digest('hex'),
  };
}

// Reads the titular topic and its backup counterpart. Nothing is written until `remove` is called.
export async function libraryTopic({ invoke, privateChat, peerFor, forum, backupForum, topicId, backupTopicFor }) {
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
  const entry = await titled(peerFor(chat), topicId);
  const letter = entry && topicLetter(entry.title);
  if (!letter) return { blocked: 'not_letter' };
  const backupTopicId = await backupTopicFor(letter);
  if (!backupTopicId) return { blocked: 'no_rebuild' };
  const copy = await titled(peerFor(backup), backupTopicId);
  if (copy?.title !== letterTopicTitle(letter)) return { blocked: 'backup_missing' };
  try {
    const posts = await topicPublications(invoke, peerFor(chat), topicId);
    const copies = await topicPublications(invoke, peerFor(backup), backupTopicId);
    return { letter, title: entry.title, posts, copies, remove: ids => removeMessages(invoke, chat, ids) };
  } catch (error) {
    if (error instanceof MirrorPreflightError) return { blocked: 'history' };
    throw error;
  }
}
