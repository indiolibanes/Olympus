// Picks wallpapers from the owner's Drive library. Danbooru and Pixiv only describe the files already there.
import { artworkId } from '../pixiv.mjs';

const tags = value => typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];
const unwanted = new Set(['comic', '4koma', 'chibi', 'monochrome', 'greyscale', 'sketch', 'text_focus', 'meme',
  'cosplay', 'photo_(medium)', 'ai-generated', 'ai-assisted', 'multiple_views', 'reference_sheet']);
const base = tag => tag.replace(/(_\([^)]*\))+$/, '');
const adultTag = /^(?:r[-_ ]?18g?\+?|nsfw)$/i;
const adultPath = /(?:^|[^a-z0-9])(?:r[-_ ]?18g?\+?|nsfw)(?:[^a-z0-9]|$)/i;
const words = text => ' ' + String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

export const characterName = tag => base(tag).replaceAll('_', ' ').replace(/\b\p{Ll}/gu, letter => letter.toUpperCase());

// The one woman shown in a post, or null. "rover" gives way to "female_rover" on the same post.
export function soloCharacter(post) {
  const general = new Set(tags(post?.tag_string_general ?? post?.tag_string));
  if (!general.has('solo') || !general.has('1girl') || tags(post?.tag_string).some(tag => unwanted.has(tag))) return null;
  const names = [...new Set(tags(post.tag_string_character).map(base))];
  const specific = names.filter(name => !names.some(other => other !== name && other.endsWith('_' + name)));
  if (specific.length !== 1) return null;
  return tags(post.tag_string_character).filter(tag => base(tag) === specific[0]).sort((a, b) => a.length - b.length)[0];
}

export function rankCharacters(posts) {
  const count = new Map();
  for (const post of posts) {
    const tag = soloCharacter(post);
    if (tag) count.set(tag, (count.get(tag) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, total]) => ({ tag, total }));
}

export const fits = {
  phone: ({ width: w, height: h }) => h / w >= 1.45 && h / w <= 2.4 && w >= 900 && h >= 1600,
  tablet: ({ width: w, height: h }) => w / h >= 1.25 && w / h <= 1.9 && w >= 1800 && h >= 1100,
};

export const pixivWallpaperId = artworkId;
export const danbooruId = name => /(?:^|[ _-])danbooru[ _-]([1-9]\d{0,11})(?=\.[a-z0-9]+$)/i.exec(name)?.[1] ?? null;
const tagTexts = list => (Array.isArray(list) ? list : []).flatMap(item =>
  typeof item === 'string' ? [item] : [item?.tag, item?.en, item?.text].filter(value => typeof value === 'string'));
export const isAdult = list => tagTexts(list).some(tag => adultTag.test(tag));

// Advisory classification only: a local adult marker wins over conflicting or absent provider metadata.
export function classification(file, { entry, post, pixiv } = {}) {
  if (adultPath.test(file.name) || adultPath.test(file.folder ?? '') || isAdult(entry?.tags) || isAdult(pixiv?.tags) ||
      ['e', 'q'].includes(post?.rating) || ['R18', 'R18G'].includes(pixiv?.rating)) return 'adult';
  if (post?.rating === 's') return 'sensitive';
  if (post?.rating === 'g' || pixiv?.rating === 'general') return 'general';
  return 'unknown';
}

// Which of the known characters an owned image shows. Ratings never determine eligibility.
export function identify(file, characters, { entry, post, pixiv } = {}) {
  if (post) {
    const tag = soloCharacter(post);
    return tag ? characters.find(item => base(item.tag) === base(tag) || words(item.name) === words(characterName(tag))) ?? null : null;
  }
  const texts = [file.name, file.folder, ...(entry?.labels ?? []).map(label => label.text),
    ...tagTexts(entry?.tags), ...tagTexts(pixiv?.tags)].map(words);
  const found = characters.filter(item => texts.some(text => text.includes(words(item.name))));
  const specific = found.filter(item => !found.some(other => other !== item && words(other.name).includes(words(item.name))));
  return specific.length === 1 ? specific[0] : null;
}

// Candidates per device and character, best first: the owner's favorites on Danbooru, then the largest.
export function candidates(files, characters, { entries = new Map(), posts = new Map(), pixivMetadata = new Map(), liked = new Set() } = {}) {
  const groups = { phone: new Map(), tablet: new Map() };
  let unnamed = 0;
  for (const file of files) {
    const devices = Object.keys(fits).filter(device => file.width && file.height && fits[device](file));
    if (!devices.length) continue;
    const id = danbooruId(file.name);
    const pixiv = id ? null : artworkId(file.name);
    const metadata = { entry: file.source === 'local' ? undefined : entries.get(file.id),
      post: id ? posts.get(id) : undefined, pixiv: pixiv ? pixivMetadata.get(pixiv) : undefined };
    const character = identify(file, characters, metadata);
    if (!character) { unnamed += 1; continue; }
    const choice = { ...file, favorite: id !== null && liked.has(id), pixiv, rating: classification(file, metadata) };
    for (const device of devices) {
      if (!groups[device].has(character.name)) groups[device].set(character.name, []);
      groups[device].get(character.name).push(choice);
    }
  }
  for (const group of Object.values(groups)) {
    for (const list of group.values()) list.sort((a, b) => b.favorite - a.favorite || b.width * b.height - a.width * a.height);
  }
  return { groups, unnamed };
}

// Favorites first, then whoever has the most images in the Drive.
export function characterOrder(characters, groups) {
  const count = name => (groups.phone.get(name)?.length ?? 0) + (groups.tablet.get(name)?.length ?? 0);
  return characters.filter(item => count(item.name))
    .sort((a, b) => b.favorite - a.favorite || count(b.name) - count(a.name) || b.total - a.total);
}
