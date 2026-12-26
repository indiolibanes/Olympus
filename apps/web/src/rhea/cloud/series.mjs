// The organized library as series, read from what each letter topic already holds: a cover whose caption names
// the work and carries its MyAnimeList sheet, followed by that work's files. Pure functions, no Telegram.
import { releaseFansub, stripFansubPrefix } from '../library/forum-names.mjs';

const media = /\.(?:mkv|mp4|avi|webm|m4v|mov|ts|rar|zip|7z)$/iu;
const sizeSuffix = /\s*\[\s*(?:tamanho indisponível|\d+(?:[.,]\d+)?\s*(?:[KMGT]i?B|bytes)(?: parcial)?)\s*\]\s*$/iu;
const formats = { 'Série de TV': 'TV', 'Série curta': 'TV_SHORT', Filme: 'MOVIE', Especial: 'SPECIAL', OVA: 'OVA', ONA: 'ONA',
  'Clipe musical': 'MUSIC' };
const statuses = ['Finalizado', 'Em exibição', 'Ainda não exibido'];
const romans = { II: 2, III: 3, IV: 4, V: 5, VI: 6 };
const tail = /^(?:final|end|v\d|bd|bdrip|bluray|web|webrip|dvd|dvdrip|hevc|x26[45]|h26[45]|avc|aac|flac|opus|ac3|\d{1,2}bits?|hi10p?|\d{3,4}p\w*|\d{3,4}x\d{3,4}\w*|(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8})$/iu;

export const compactName = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const firstWord = value => String(value ?? '').normalize('NFKD').toLowerCase().split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? '';
const list = value => value.split(',').map(item => item.trim()).filter(Boolean).slice(0, 8);

export function parseCover(caption = '') {
  const lines = String(caption).split(/\r?\n/u).map(line => line.trim());
  const after = prefix => lines.find(line => line.startsWith(prefix))?.slice(prefix.length).trim();
  const sheetAt = lines.findIndex(line => line.startsWith('Ficha técnica'));
  const sheetTitle = sheetAt < 0 ? '' : lines[sheetAt].split('·').slice(1).join('·').trim();
  const facts = sheetAt < 0 ? [] : (lines[sheetAt + 1] ?? '').split('·').map(item => item.trim());
  const heading = (lines.find(Boolean) ?? '').replace(sizeSuffix, '').trim();
  const title = heading && !heading.startsWith('Ficha técnica') && !/^https?:/iu.test(heading) ? heading : sheetTitle;
  const year = facts.find(item => /^(?:19|20)\d{2}$/u.test(item));
  const episodes = facts.map(item => /^(\d{1,4}) episódios?$/u.exec(item)?.[1]).find(Boolean);
  const score = /Nota no MyAnimeList: (\d{1,2}(?:\.\d{1,2})?)/u.exec(caption)?.[1];
  const malId = /myanimelist\.net\/anime\/(\d{1,9})/u.exec(caption)?.[1];
  const studios = after('Estúdio:') ?? after('Estúdios:');
  return {
    title,
    ...(sheetTitle && { sheetTitle }),
    ...(malId && { malId: Number(malId) }),
    ...(facts.some(item => Object.hasOwn(formats, item)) && { format: formats[facts.find(item => Object.hasOwn(formats, item))] }),
    ...(year && { year: Number(year) }),
    ...(episodes && { episodes: Number(episodes) }),
    ...(score && { score: Number(score) }),
    status: statuses.find(status => lines.some(line => line.endsWith(status))),
    studios: studios ? list(studios) : [],
    genres: after('Gêneros:') ? list(after('Gêneros:')) : [],
    synopsis: after('Sinopse:') ?? '',
    aliases: after('Outros títulos:')?.split('·').map(item => item.trim()).filter(Boolean).slice(0, 6) ?? [],
    fansubs: after('Fansub:')?.split('·').map(item => item.trim()).filter(Boolean).slice(0, 4) ?? [],
  };
}

// The organizer writes the corrected release name as the first caption line. It is used only when it is the same
// name as the file's, letter for letter: Telegram and some browsers drop the brackets from the stored filename.
export function releaseName(filename, caption = '') {
  const first = String(caption).split(/\r?\n/u, 1)[0].trim();
  const stem = value => compactName(value.replace(media, ''));
  return first && stem(first) === stem(filename) ? first.replace(media, '') : filename.replace(media, '');
}

const bare = value => value.replace(/\[[^\]]*\]|\([^)]*\)/gu, ' ').replace(/\[[^\]]*$/u, ' ')
  .replace(/_/gu, ' ').replace(/(?<!\d)\.|\.(?!\d)/gu, ' ').replace(/\s+/gu, ' ').trim();

// Season, episode and part as a release name writes them, and the series title in front of them.
export function episodeOf(release) {
  const text = bare(release);
  const part = /(?:\bpart[e]?|\bpt)\s?(\d{1,2})\b/iu.exec(text)?.[1] ?? /\.part(\d{1,3})\b/iu.exec(release)?.[1];
  const found = (match, season) => ({ title: text.slice(0, match.index).replace(/[\s\-–:]+$/u, '').trim(),
    episode: Number(match[match.length - 1]), ...(season !== undefined && { season: Number(season) }),
    ...(part && { part: Number(part) }) });
  let match = /\bS(\d{1,2})\s?E(\d{1,4})\b/iu.exec(text);
  if (match) return found(match, match[1]);
  match = /(?:^|\s)(?:E|EP|Episode|Episodio|Episódio)\s?(\d{1,4})(?=$|\s|v\d)/iu.exec(text);
  if (match) return found(match);
  const dashed = [...text.matchAll(/\s[-–]\s(\d{1,4})(?:v\d)?(?=$|\s)/gu)];
  if (dashed.length) return found(dashed.at(-1));
  const tokens = text.split(' ');
  while (tokens.length > 1 && tail.test(tokens.at(-1))) tokens.pop();
  const number = /^(\d{1,4})(?:v\d)?$/iu.exec(tokens.at(-1) ?? '')?.[1];
  if (number !== undefined && tokens.length > 1) {
    return { title: tokens.slice(0, -1).join(' '), episode: Number(number), ...(part && { part: Number(part) }) };
  }
  return { title: tokens.join(' '), ...(part && { part: Number(part) }) };
}

// "Title 2nd Season", "Title III", "Title 2", "Title OVA": the work, and which of its entries this is.
export function seasonOf(title = '') {
  let base = String(title).trim();
  let season;
  let part;
  let edition;
  const take = (pattern, read) => {
    const match = pattern.exec(base);
    if (!match) return false;
    read(match);
    base = (base.slice(0, match.index) + ' ' + base.slice(match.index + match[0].length)).replace(/\s+/gu, ' ').trim();
    return true;
  };
  take(/\b(?:part|parte|cour)\s+(\d{1,2})\b|\b(\d)(?:st|nd|rd|th)\s+(?:part|cour)\b/iu, match => { part = Number(match[1] ?? match[2]); });
  take(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b|\bseason\s+(\d{1,2})\b|\bS(\d{1,2})$/iu,
    match => { season = Number(match[1] ?? match[2] ?? match[3]); });
  take(/\b(OVAs?|OADs?|ONAs?|Specials?|Especial|Especiais|Movies?|Films?|Filmes?|Gekijouban)\b/iu, match => {
    const word = match[1].toLowerCase();
    edition = /^o(?:va|ad)/u.test(word) ? 'OVA' : word.startsWith('ona') ? 'ONA' : /^(?:sp|es)/u.test(word) ? 'SPECIAL' : 'MOVIE';
  });
  if (season === undefined) {
    take(/\s(II|III|IV|V|VI)(?=$|\s*[:\-–!?])/u, match => { season = romans[match[1]]; });
  }
  if (season === undefined && !edition) {
    take(/(?<=\p{L}[!?]*)\s([2-9])(?=$|\s*:)/u, match => { season = Number(match[1]); });
  }
  base = base.replace(/\s*[:\-–]\s*$/u, '').replace(/\s+([:!?])/gu, '$1').trim();
  return { base: base || String(title).trim(), ...(season !== undefined && { season }), ...(part !== undefined && { part }),
    ...(edition && { edition }) };
}

const order = (a, b) => (a.fansub ?? '').localeCompare(b.fansub ?? '') || (a.season ?? 0) - (b.season ?? 0) ||
  (a.episode ?? Infinity) - (b.episode ?? Infinity) || (a.part ?? 0) - (b.part ?? 0) || a.id - b.id;

function fileEntry(message) {
  const release = releaseName(message.name, message.caption);
  const parsed = episodeOf(release);
  const fansub = releaseFansub(release);
  const title = bare(stripFansubPrefix(release));
  return { id: message.id, name: release, size: message.size, ...(fansub && { fansub }),
    title: episodeOf(title).title, corrected: release !== message.name.replace(media, ''),
    ...(parsed.episode !== undefined && { episode: parsed.episode }), ...(parsed.season !== undefined && { season: parsed.season }),
    ...(parsed.part !== undefined && { part: parsed.part }) };
}

const block = (id, cover, caption) => ({ id, title: cover.title, sheet: cover, caption, files: [], cover: Boolean(caption !== null) });

function matches(target, title) {
  const word = firstWord(title);
  return [target.title, target.sheet.sheetTitle, ...(target.sheet.aliases ?? [])].some(name => name && firstWord(name) === word);
}

// `messages` are `{ id, kind: 'cover' | 'file', caption, name, size }` of one topic. A file belongs to the cover
// above it; a file that names another work with its corrected name, or has no cover at all, is listed on its own.
export function buildSeries(messages) {
  const blocks = [];
  const loose = new Map();
  let current;
  for (const message of [...messages].sort((a, b) => a.id - b.id)) {
    if (message.kind === 'cover') {
      const cover = parseCover(message.caption);
      if (!cover.title) continue;
      current = blocks.find(item => item.cover && (cover.malId ? item.sheet.malId === cover.malId :
        compactName(item.title) === compactName(cover.title))) ?? null;
      if (!current) blocks.push(current = block(message.id, cover, message.caption ?? ''));
      continue;
    }
    if (message.kind !== 'file') continue;
    const file = fileEntry(message);
    let target = current;
    if (!target || (file.corrected && file.title.length > 2 && !matches(target, file.title))) {
      const key = compactName(file.title) || String(file.id);
      target = blocks.find(item => compactName(item.title) === key) ?? loose.get(key);
      if (!target) {
        loose.set(key, target = block(file.id, { title: file.title || file.name, studios: [], genres: [], aliases: [], fansubs: [],
          synopsis: '' }, null));
        blocks.push(target);
      }
    }
    target.files.push(file);
  }

  for (const item of blocks) {
    const previous = new Map();
    item.unordered = item.files.some(file => {
      if (file.episode === undefined) return false;
      const key = (file.fansub ?? '') + '/' + (file.season ?? '');
      const last = previous.get(key);
      previous.set(key, file.episode);
      return last !== undefined && file.episode < last;
    });
    item.files.sort(order);
    Object.assign(item, seasonOf(item.title), { title: item.title });
    item.edition ??= ['OVA', 'ONA', 'SPECIAL', 'MOVIE'].includes(item.sheet.format) ? item.sheet.format : undefined;
  }

  // "Kimetsu no Yaiba: Yuukaku-hen" is filed with "Kimetsu no Yaiba" when that work is also in the topic.
  const bases = blocks.map(item => item.base).sort((a, b) => a.length - b.length);
  for (const item of blocks) {
    const parent = bases.find(base => base.length < item.base.length && item.base.toLowerCase().startsWith(base.toLowerCase()) &&
      /^\s*[:\-–!?]/u.test(item.base.slice(base.length)));
    item.work = compactName(parent ?? item.base) || compactName(item.title);
    item.workTitle = parent ?? item.base;
  }
  return blocks;
}

export function seriesSummary(item) {
  const { sheet, files } = item;
  const fansubs = [...new Set([...files.map(file => file.fansub), ...sheet.fansubs].filter(Boolean))].slice(0, 8);
  return { id: item.id, title: item.title, work: item.work, workTitle: item.workTitle,
    ...(sheet.sheetTitle && sheet.sheetTitle !== item.title && { sheetTitle: sheet.sheetTitle }),
    ...(sheet.malId && { malId: sheet.malId }), ...(sheet.format && { format: sheet.format }),
    ...(sheet.year && { year: sheet.year }), ...(sheet.episodes && { episodes: sheet.episodes }),
    ...(sheet.score && { score: sheet.score }), ...(sheet.status && { status: sheet.status }),
    ...(item.season !== undefined && { season: item.season }), ...(item.part !== undefined && { part: item.part }),
    ...(item.edition && { edition: item.edition }), studios: sheet.studios, genres: sheet.genres, aliases: sheet.aliases,
    fansubs, files: files.length, size: files.reduce((total, file) => total + (file.size ?? 0), 0),
    cover: item.cover, unordered: item.unordered };
}
