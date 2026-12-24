// The owner's sentence or link, turned into what the wallpaper page needs. Shared by the page and the MCP tool.
export const maxPerDevice = 30;
export const defaultWork = 'wuthering_waves';
const works = [
  [/wuthering|wuwa/, 'wuthering_waves'], [/genshin/, 'genshin_impact'], [/star\s*rail|\bhsr\b/, 'honkai:_star_rail'],
  [/zenless|\bzzz\b/, 'zenless_zone_zero'], [/arknights/, 'arknights'], [/blue\s*archive/, 'blue_archive'],
];
const devices = { phone: /celular|telefone|smartphone|phone/g, tablet: /tablet|ipad/g };

export const workTag = value => /^[a-z0-9_:.'!-]{2,80}$/.test(value ?? '') ? value : defaultWork;
export const clampCount = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? Math.min(number, maxPerDevice) : fallback;
};

// Each device takes the last number written before its name: "15 ... celular e outras 15 para o tablet".
export function parseRequest(text) {
  const plain = String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const counts = {};
  for (const [device, pattern] of Object.entries(devices)) {
    const at = [...plain.matchAll(pattern)][0]?.index;
    if (at === undefined) continue;
    const before = [...plain.slice(0, at).matchAll(/\d+/g)].at(-1)?.[0];
    counts[device] = clampCount(before, 15) || 15;
  }
  const none = !('phone' in counts) && !('tablet' in counts);
  return { work: works.find(([pattern]) => pattern.test(plain))?.[1] ?? defaultWork,
    phone: none ? 15 : counts.phone ?? 0, tablet: none ? 15 : counts.tablet ?? 0 };
}

export function wallpaperLink(origin, { work, phone, tablet, characters } = {}) {
  const query = new URLSearchParams({ obra: workTag(work), celular: String(clampCount(phone, 15)), tablet: String(clampCount(tablet, 15)) });
  if (characters?.length) query.set('personagens', characters.join(','));
  return origin + '/olympus/iris/wallpapers?' + query;
}
