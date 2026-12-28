import { Api } from 'teleproto';
import { captionWithCoverDetails } from '../src/rhea/library/catalog-caption-contract.mjs';
import { publication } from './cover-cleanup.mjs';

const refused = new Set(['CHAT_ADMIN_REQUIRED', 'CHAT_WRITE_FORBIDDEN', 'MESSAGE_EDIT_TIME_EXPIRED', 'MESSAGE_AUTHOR_REQUIRED',
  'MEDIA_CAPTION_TOO_LONG', 'WEBPAGE_CURL_FAILED', 'WEBPAGE_MEDIA_EMPTY', 'MEDIA_EMPTY', 'PHOTO_INVALID_DIMENSIONS']);
// The size the caption ends with is about the files, so it stays when the name changes.
const sizeNote = /\s*(\[[^\[\]]{1,40}\])\s*$/u;

// Who released the files is not part of the MyAnimeList sheet, so that line of the old caption is carried over.
// The synopsis gives up room for it when the caption would not fit.
function withFansub(title, details, previous) {
  const fansub = previous.split('\n').find(line => line.startsWith('Fansub:'));
  if (!fansub || /^Fansub:/mu.test(details)) return captionWithCoverDetails(title, details);
  const lines = details.split('\n');
  const link = lines.findIndex(line => line.startsWith('https://myanimelist.net/'));
  lines.splice(link < 0 ? lines.length : link, 0, fansub);
  const caption = () => captionWithCoverDetails(title, lines.join('\n'));
  const synopsis = lines.findIndex(line => line.startsWith('Sinopse:'));
  const excess = caption().length - 1024;
  if (excess > 0 && synopsis >= 0) {
    const room = lines[synopsis].length - excess - 1;
    if (room > 40) lines[synopsis] = lines[synopsis].slice(0, room).replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + '…';
    else lines.splice(synopsis, 1);
  }
  return caption();
}

// Replaces the name, the sheet and the picture of one cover: for a cover published with the wrong work.
export async function replaceCover({ invoke, chat, peer, topicId, id, title, details, image }) {
  const channel = new Api.InputChannel({ channelId: chat.id, accessHash: chat.accessHash });
  const read = async () => (await invoke(new Api.channels.GetMessages({ channel, id: [new Api.InputMessageID({ id })] })))
    .messages?.find(message => message.id === id);
  const message = await read();
  const reply = message?.replyTo?.replyToTopId ?? message?.replyTo?.replyToMsgId;
  if (message?.className !== 'Message' || id <= topicId || reply !== topicId ||
      message.peerId?.channelId?.toString() !== chat.id.toString() || publication(message)?.kind !== 'cover') {
    return { state: 'cover_refused' };
  }
  const note = sizeNote.exec((message.message ?? '').split('\n')[0])?.[1];
  const caption = withFansub(note ? title + ' ' + note : title, details, message.message ?? '');
  if (caption.length > 1024) return { state: 'cover_refused' };
  try {
    await invoke(new Api.messages.EditMessage({ peer, id, message: caption, entities: [],
      media: new Api.InputMediaPhotoExternal({ url: image }) }), { maxRetryCount: 1 });
  } catch (error) {
    if (error?.errorMessage !== 'MESSAGE_NOT_MODIFIED') {
      if (!refused.has(error?.errorMessage)) throw error;
      return { state: 'cover_refused' };
    }
  }
  return (await read())?.message === caption ? { state: 'cover_fixed' } : { state: 'cover_refused' };
}
