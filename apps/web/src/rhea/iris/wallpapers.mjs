// Picks wallpapers from Danbooru: who the owner favours, then one general-rated image per character and device.
const tags = value => typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];
const unwanted = new Set(['comic', '4koma', 'chibi', 'monochrome', 'greyscale', 'sketch', 'text_focus', 'meme',
  'cosplay', 'photo_(medium)', 'ai-generated', 'ai-assisted', 'multiple_views', 'reference_sheet']);
const base = tag => tag.replace(/(_\([^)]*\))+$/, '');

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

const fits = {
  phone: ({ image_width: w, image_height: h }) => h / w >= 1.45 && h / w <= 2.4 && w >= 900 && h >= 1600,
  tablet: ({ image_width: w, image_height: h }) => w / h >= 1.25 && w / h <= 1.9 && w >= 1800 && h >= 1100,
};

export function usable(post, tag, maxBytes) {
  return post?.rating === 'g' && !post.is_banned && !post.is_deleted && typeof post.file_url === 'string' &&
    /\.(?:jpe?g|png|webp)$/i.test(post.file_url) && post.file_size <= maxBytes && soloCharacter(post) !== null &&
    base(soloCharacter(post)) === base(tag);
}

// The owner's own favorites come first; then the best scored.
export function pickWallpapers(favorites, popular, tag, maxBytes) {
  const byScore = posts => [...posts].filter(post => usable(post, tag, maxBytes)).sort((a, b) => b.score - a.score);
  const ordered = [...byScore(favorites).map(post => [post, true]), ...byScore(popular).map(post => [post, false])];
  return Object.fromEntries(Object.entries(fits).map(([device, fit]) => [device, ordered.find(([post]) => fit(post)) ?? null]));
}
