// Deletes repeated covers of one organized letter. The list is computed again from the topic as it is now, so a
// cover that gained files, or that is the only one of its work, is never removed.
import { buildSeries } from '../src/rhea/cloud/series.mjs';
import { MirrorPreflightError, removeMessages, topicPublications } from './mirror-messages.mjs';

const filename = document => document.attributes
  ?.find(attribute => attribute.className === 'DocumentAttributeFilename')?.fileName;

// The same reading of a publication as the series index: a photo or a captioned image is a cover, a document a file.
export function publication(message) {
  const { photo, document } = message.media ?? {};
  const caption = typeof message.message === 'string' ? message.message.slice(0, 1024) : '';
  if (photo?.className === 'Photo') return { id: message.id, kind: 'cover', caption, name: 'foto', size: 0 };
  if (document?.className !== 'Document') return null;
  const cover = caption && document.mimeType?.startsWith('image/');
  return { id: message.id, kind: cover ? 'cover' : 'file', caption, name: filename(document) ?? 'arquivo',
    size: Number(document.size) };
}

export async function removeRepeatedCovers({ invoke, chat, peer, topicId, ids }) {
  let posts;
  try {
    posts = await topicPublications(invoke, peer, topicId);
  } catch (error) {
    if (error instanceof MirrorPreflightError) return { state: 'unavailable' };
    throw error;
  }
  const repeated = new Set(buildSeries(posts.map(publication).filter(Boolean)).flatMap(item => item.duplicates));
  if (!ids.every(id => repeated.has(id))) return { state: 'covers_changed' };
  return { state: 'covers_removed', removed: await removeMessages(invoke, chat, ids) };
}
