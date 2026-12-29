// The organized library as series, read from what each letter topic already holds: a cover whose caption names
// the work and carries its MyAnimeList sheet, followed by that work's files. Pure functions, no Telegram.
import { releaseFansub, stripFansubPrefix } from '../library/forum-names.mjs';
import { releaseExtra } from '../library/anime-enrichment.mjs';
import { foldName, rebuildFilm } from './series-catalog.mjs';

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
  const transport = value => value.replace(media, '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const original = transport(filename);
  const extended = original.length >= 40 && media.test(first) && releaseExtra(first) &&
    transport(first).startsWith(original + ' ');
  return first && (stem(first) === stem(filename) || extended) ? first.replace(media, '') : filename.replace(media, '');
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
  // "Title (Movie)" leaves empty brackets once the word is taken.
  base = base.replace(/\(\s*\)|\[\s*\]/gu, ' ').replace(/\s+/gu, ' ')
    .replace(/\s*[:\-–]\s*$/u, '').replace(/\s+([:!?])/gu, '$1').trim();
  return { base: base || String(title).trim(), ...(season !== undefined && { season }), ...(part !== undefined && { part }),
    ...(edition && { edition }) };
}

const order = (a, b) => (a.fansub ?? '').localeCompare(b.fansub ?? '') || (a.season ?? 0) - (b.season ?? 0) ||
  (a.episode ?? Infinity) - (b.episode ?? Infinity) || (a.part ?? 0) - (b.part ?? 0) || a.id - b.id;

// Groups whose names arrive without brackets when Telegram or a browser drops them.
const groups = ['Eternal Animes', 'EA', 'EmmidSubs', 'Akogare Fansub', 'Kyoshiro&Nippon', 'Kyoshiro', 'Yami',
  'FsnGuildSubvision', 'Dollars Fansub', 'Moshi Moshi', 'New Wave'];
const signatures = new Map([['ea', 'Eternal Animes'], ['kyoshiro&nippon', 'Kyoshiro & Nippon'],
  ['kiyoterufansub', 'Kiyoteru Fansub']]);
const fansubName = name => signatures.get(name.toLowerCase()) ?? name;
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
// A short all-capitals signature may be glued to the title ("EAAurora"); any other group needs a separator.
const groupPattern = name => new RegExp('^' + name.split(/[ _.]+/u).map(escape).join('[ _.]+') +
  (/^\p{Lu}{2,3}$/u.test(name) ? '(?:[ _.-]+|(?=\\p{Lu}\\p{Ll}))' : '[ _.-]+'), 'u');

// "EmmidSubs_&_Eternal_Animes_Title": the groups in front of a bracket-less name, and what follows them.
function leadingGroups(release, known) {
  if (release.startsWith('[')) return undefined;
  const found = [];
  let rest = release;
  for (;;) {
    const match = known.map(name => ({ name, text: groupPattern(name).exec(rest)?.[0] }))
      .filter(item => item.text && item.text.length < rest.length)
      .sort((a, b) => b.text.length - a.text.length)[0];
    if (!match) break;
    found.push(fansubName(match.name));
    rest = rest.slice(match.text.length);
    const joint = /^&[ _.]+/u.exec(rest);
    if (!joint) break;
    rest = rest.slice(joint[0].length);
  }
  return found.length ? { fansub: [...new Set(found)].join(' & '), rest } : undefined;
}

// Where the release details start in a name that lost its brackets.
const technical = /\s(?:BD|BDRip|Blu[ -]?Ray|WEBRip|WEB[ -]DL|DVDRip|FULLHD|Dual [AÁ]udio|\d{3,4}p|\d{3,4}x\d*\S*|x26[45]|HEVC)(?=\s|$).*$/iu;
// "… 01 The Chosen …": a zero-padded number inside the name is the episode, followed by its own title.
const paddedEpisode = /\s0(\d)(?:v\d)?(?=\s|$)/u;

function fileEntry(message, known) {
  const release = releaseName(message.name, message.caption);
  const parsed = episodeOf(release);
  const signed = leadingGroups(release, known);
  const tag = signed?.fansub ?? releaseFansub(release);
  const fansub = tag && fansubName(tag);
  const stripped = (signed?.rest ?? stripFansubPrefix(release)).replace(/^(?:ESPECIAL|OVA)(?=\p{Lu}\p{Ll})/u, '');
  const extra = releaseExtra(stripped);
  let text = bare(stripped).replace(technical, '');
  const padded = paddedEpisode.exec(text);
  if (padded) text = text.slice(0, padded.index).replace(/(?:\s(?:Epis[óo]dio|Episode|EP?)|[\s\-–:])+$/iu, '');
  const named = episodeOf(text);
  const rebuild = rebuildFilm(text);
  const episode = parsed.episode ?? (padded ? Number(padded[1]) : named.episode);
  // Only a whole video is a safe duplicate: the parts of a split archive can share a name and a size.
  const copy = message.size > 0 && /\.(?:mkv|mp4|avi|webm|m4v|mov|ts)$/iu.test(message.name) ?
    compactName(release) + '|' + message.size : undefined;
  return { id: message.id, name: release, size: message.size, ...(fansub && { fansub }),
    title: rebuild ? text : named.title, corrected: release !== message.name.replace(media, ''), copy, extra,
    ...(!rebuild && !extra && episode !== undefined && { episode }),
    ...((extra?.season ?? parsed.season) !== undefined && !rebuild && { season: extra?.season ?? parsed.season }),
    ...(parsed.part !== undefined && { part: parsed.part }) };
}

const block = (id, cover, caption) => ({ id, title: cover.title, sheet: cover, caption, files: [], covers: [],
  cover: Boolean(caption !== null) });

const coverNames = item => [item.title, item.sheet.sheetTitle, ...(item.sheet.aliases ?? [])].filter(Boolean);

const editionLineage = value => foldName(value.replace(/\bwa (?=love com(?:e|edy)\b)/giu, '')
  .replace(/\blove come\b/giu, 'love comedy'));

function editionCovers(extra, blocks) {
  const key = editionLineage(extra.work);
  return blocks.filter(item => {
    const wanted = extra.type.toUpperCase();
    return (item.sheet.format ?? seasonOf(item.title).edition) === wanted && coverNames(item).some(name => {
      const lineage = seasonOf(name.split(/[:꞉]/u, 1)[0]);
      return editionLineage(lineage.base) === key && (extra.season === undefined || lineage.season === extra.season);
    });
  });
}
const filler = new Set(['no', 'the', 'wa', 'ga', 'to', 'ni', 'wo', 'of', 'movie', 'season', 'ova', 'special']);
const words = value => new Set(String(value).normalize('NFKD').toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u)
  .map(word => foldName(word).replace(/(?<=.{4})s$/u, '')).filter(word => word && !filler.has(word)));

// Whether a file under a cover is a file of that work, however its release spells the title.
function belongs(target, file) {
  const movie = rebuildFilm(file.title);
  const coverMovie = coverNames(target).map(rebuildFilm).find(Boolean);
  if (movie && coverMovie) return movie === coverMovie;
  const title = foldName(file.title);
  if (title.length < 3 || !/\p{L}/u.test(file.title)) return true;
  const whole = foldName(file.name);
  const own = words(file.title);
  // An extra of the work ("… 23 OVA …") is posted with it under a name that only shares its beginning.
  const extra = /(?<![\p{L}\p{N}])(?:OVA|OAD|Specials?|Especial|NCOP|NCED)(?![\p{L}\p{N}])/iu.test(file.name.replace(/_/gu, ' '));
  return coverNames(target).some(name => {
    if (extra && foldName(firstWord(name)) === foldName(firstWord(file.title))) return true;
    const keys = [foldName(name), foldName(seasonOf(name).base)];
    return keys.some(key => key.length < 3 || whole.includes(key.slice(0, 12)) || key.startsWith(title)) ||
      [...words(name)].filter(word => own.has(word)).length >= 2;
  });
}

// "Title Filme 1 …", "Title The Movie", "Title Movie": the word says it is a film and is not part of its name.
const filmWords = /(?<![\p{L}\p{N}])(?:the[ _]movie|movie|filme|gekijouban)(?:[ _]\d{1,2}(?![\p{L}\p{N}]))?(?![\p{L}\p{N}])/giu;
const extraWords = /(?<![\p{L}\p{N}])(?:OVA|OAD|SP\d{0,2}|Specials?|Especial|Especiais|NCOP|NCED)(?![\p{L}\p{N}])/iu;
const saysFilm = value => new RegExp(filmWords.source, 'iu').test(value ?? '');
// The whole name of a work, with films kept apart from the series they share it with.
const nameKey = (value, film) => {
  const movie = rebuildFilm(value);
  return movie ? 'film:evangelion-rebuild:' + movie : (film ? 'film:' : '') + foldName(String(value ?? '').replace(filmWords, ' '));
};
const filmCover = item => Boolean(rebuildFilm(item.title)) || item.sheet.format === 'MOVIE' || saysFilm(item.title) || saysFilm(item.sheet.sheetTitle);
const coverKeys = item => new Set(coverNames(item).map(name => nameKey(name, filmCover(item))));
const fileKey = file => nameKey(file.title, saysFilm(file.title));
// The same work whether or not the caption writes "1st Season" or "Movie".
// How a release was encoded, as its filename tells it: "HEVC DUAL" and "Hi10p" copies of a season are not one run.
const encoding = name => [...String(name ?? '').replace(/_/gu, ' ').matchAll(
  /(?<![\p{L}\p{N}])(?:HEVC|x26[45]|H26[45]|Hi10p?|10 ?bits?|BDRip|BD|WEB|DUAL|FLAC|\d{3,4}p|\d{3,4}x\d{3,4})(?![\p{L}\p{N}])/giu)]
  .map(match => match[0].toLowerCase()).sort().join(' ');
const workKey = title => foldName(String(title ?? '').replace(filmWords, ' ').replace(/(?<![\p{L}\p{N}])1st[ _]season/giu, ' '));

// A work published under two covers is one entry. The cover that stays has the MyAnimeList sheet and, between
// two of them, the files; the others are repeated covers only when no file sits directly below them.
function mergeCovers(blocks) {
  for (const item of [...blocks]) {
    if (item.covers.some(cover => cover.files)) continue;
    const other = blocks.find(entry => entry !== item && workKey(entry.title) === workKey(item.title) &&
      (!item.sheet.malId || item.sheet.malId === entry.sheet.malId) &&
      // Across a film and a series, only a bare cover posted beside the film's sheet is the same cover twice:
      // "Title Movie" beside "Title" can be a film whose files are missing.
      (filmCover(entry) === filmCover(item) || (!item.sheet.malId && entry.sheet.malId && filmCover(entry) &&
        entry.covers.some(cover => item.covers.some(own => Math.abs(cover.position - own.position) === 1)))));
    if (!other) continue;
    other.covers.push(...item.covers);
    blocks.splice(blocks.indexOf(item), 1);
  }
  for (const item of blocks) {
    const kept = [...item.covers].sort((a, b) => Number(Boolean(b.sheet.malId)) - Number(Boolean(a.sheet.malId)) ||
      Number(b.files > 0) - Number(a.files > 0) || a.id - b.id)[0];
    Object.assign(item, { id: kept.id, sheet: kept.sheet, title: kept.sheet.title, caption: kept.caption });
    item.duplicates = item.covers.filter(cover => cover !== kept && !cover.files).map(cover => cover.id).sort((a, b) => a - b);
  }
}

function knownGroups(messages) {
  const found = new Set(groups);
  for (const message of messages) {
    if (message.kind === 'cover') {
      for (const name of parseCover(message.caption).fansubs) found.add(name);
    } else {
      const tag = /^\[([^\[\]]{2,40})\]/u.exec(releaseName(message.name ?? '', message.caption))?.[1].trim();
      if (tag && /\p{L}/u.test(tag)) found.add(tag.replace(/_/gu, ' '));
    }
  }
  return [...found].filter(name => name.length >= 2);
}

// The size a cover announces for its run, in either decimal or binary units, as [bytes, slack] pairs.
function declaredSizes(caption) {
  const match = /\[\s*(\d+(?:[.,]\d+)?)\s*([KMGT])i?B\s*\]/iu.exec(String(caption ?? '').split(/\r?\n/u, 1)[0]);
  if (!match) return [];
  const amount = Number(match[1].replace(',', '.'));
  const power = 'KMGT'.indexOf(match[2].toUpperCase()) + 1;
  return [1000, 1024].map(base => [amount * base ** power, amount * base ** power * 0.01]);
}

// A truncated Telegram filename may keep the whole season name but lose the OVA marker. The cover must
// identify a one-off edition and declare the file's size, with a single matching unnumbered publication.
function truncatedEditions(blocks, under) {
  const candidates = under.map(entry => entry.file).filter(file => !file.extra && file.episode === undefined &&
    file.title.length >= 30 && file.size > 0);
  const choices = new Map();
  const ambiguous = new Set();
  for (const block of blocks) {
    if (block.sheet.episodes !== 1 || !['OVA', 'ONA', 'SPECIAL'].includes(block.sheet.format)) continue;
    const sizes = declaredSizes(block.caption);
    if (!sizes.length) continue;
    const matches = candidates.filter(file => sizes.some(([bytes, slack]) => Math.abs(bytes - file.size) <= slack) &&
      editionCovers({ type: block.sheet.format, work: file.title, season: file.season }, [block]).length);
    if (matches.length !== 1) continue;
    const [file] = matches;
    if (choices.has(file.id)) ambiguous.add(file.id);
    choices.set(file.id, block);
  }
  for (const id of ambiguous) choices.delete(id);
  return choices;
}

// A cover of extras posted below its own files: it takes the extras directly above it when together they are
// the size it announces. Without that exact match the cover stays empty.
function adoptExtrasAbove(blocks, under) {
  for (const item of blocks) {
    if (item.files.length || item.covers?.length !== 1) continue;
    const sizes = declaredSizes(item.caption);
    const first = foldName(firstWord(item.title));
    if (!sizes.length || !first) continue;
    let position = item.covers[0].position;
    let total = 0;
    const run = [];
    for (let index = under.length - 1; index >= 0; index -= 1) {
      const entry = under[index];
      if (entry.position >= position) continue;
      if (entry.position !== position - 1 || !extraWords.test(entry.file.name.replace(/_/gu, ' ')) ||
          // A second release group without brackets can stay in front of the title, so any word may match.
          !entry.file.name.split(/[^\p{L}\p{N}]+/u).some(word => foldName(word) === first)) break;
      position = entry.position;
      total += entry.file.size ?? 0;
      run.push(entry.file);
      if (sizes.some(([bytes, slack]) => Math.abs(total - bytes) <= slack)) {
        for (const other of blocks) other.files = other.files.filter(file => !run.includes(file));
        item.files.push(...run);
        break;
      }
    }
  }
}

// `messages` are `{ id, kind: 'cover' | 'file', caption, name, size }` of one topic. A file belongs to the cover
// above it unless it names another work: it is then filed with that work's cover, or listed on its own.
export function buildSeries(messages) {
  const sorted = [...messages].sort((a, b) => a.id - b.id);
  const known = knownGroups(sorted);
  const blocks = [];
  const under = [];
  let current;
  let above;
  let position = 0;
  for (const message of sorted) {
    position += 1;
    if (message.kind === 'cover') {
      const cover = parseCover(message.caption);
      if (!cover.title) continue;
      current = blocks.find(item => cover.malId ? item.sheet.malId === cover.malId :
        foldName(item.title) === foldName(cover.title)) ?? null;
      if (!current) blocks.push(current = block(message.id, cover, message.caption ?? ''));
      current.covers.push(above = { id: message.id, sheet: cover, caption: message.caption ?? '', files: 0, position });
      continue;
    }
    if (message.kind === 'file') {
      if (above) above.files += 1;
      under.push({ file: fileEntry(message, known), cover: current, position });
    }
  }
  // Which block each file sat under must survive a merge of repeated covers.
  const posted = new Map(blocks.flatMap(item => item.covers.map(cover => [cover.id, item])));
  mergeCovers(blocks);
  const owner = new Map(blocks.flatMap(item => item.covers.map(cover => [posted.get(cover.id), item])));
  for (const entry of under) if (entry.cover) entry.cover = owner.get(entry.cover) ?? entry.cover;

  // A cover none of whose files match it keeps them all: its file names are another name of the work.
  const matched = new Set(under.filter(({ file, cover }) => cover && belongs(cover, file)).map(({ cover }) => cover));
  const loose = new Map();
  // Covers that none of the files below them name: their own files were published somewhere else in the topic.
  const keys = new Map(blocks.map(item => [item, coverKeys(item)]));
  const truncated = truncatedEditions(blocks, under);
  const orphan = new Set(blocks.filter(item => !under.some(({ file, cover }) => cover === item && keys.get(item).has(fileKey(file)))));
  const later = (cover, other) => {
    const own = seasonOf(cover.title);
    return (own.season > 1 || own.part > 1) && foldName(own.base) === foldName(seasonOf(other.title).base);
  };
  // Season files uploaded late, under the next season's cover: that season has files under its own name, and the
  // named one already holds this group's run with exactly this episode missing.
  // The raw name is read here: "Title 2 01" otherwise parses as episode 2 of "Title".
  const writes = (item, release) => coverNames(item).some(name => new RegExp(
    name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(escape).join('[^\\p{L}\\p{N}]+') + '(?!\\p{N})', 'iu').test(release));
  const fillsGap = (cover, item, key, file) => {
    if (file.episode === undefined || !cover || !later(cover, item)) return false;
    const held = under.filter(entry => entry.cover === item && entry.file.fansub === file.fansub && fileKey(entry.file) === key);
    return held.length > 0 && !held.some(entry => entry.file.episode === file.episode) &&
      under.some(entry => entry.cover === cover && writes(cover, entry.file.name));
  };
  for (const { file, cover } of under) {
    let target = cover;
    // A file that carries another cover's whole name goes to it, wherever that cover was posted.
    const key = fileKey(file);
    const named = file.title.length > 2 ? blocks.filter(item => keys.get(item)?.has(key)) : [];
    const editions = file.extra ? editionCovers(file.extra, blocks) : [];
    if (editions.length === 1) {
      [target] = editions;
    } else if (truncated.has(file.id)) {
      target = truncated.get(file.id);
    } else if (named.length === 1 && named[0] !== cover && (fillsGap(cover, named[0], key, file) ||
        ((orphan.has(named[0]) || saysFilm(file.title) || rebuildFilm(file.title)) &&
          !(cover && (keys.get(cover)?.has(key) || later(cover, named[0])))))) {
      target = named[0];
    } else if (!target || (!belongs(target, file) && (file.corrected || matched.has(target)))) {
      const key = foldName(file.title) || String(file.id);
      // A long cover name at the start of the file's also names it, when that cover has no files of its own.
      target = blocks.find(item => coverNames(item).some(name => foldName(name) === key)) ?? loose.get(key) ??
        blocks.filter(item => orphan.has(item) && foldName(item.title).length >= 20 && key.startsWith(foldName(item.title)))
          .sort((a, b) => b.title.length - a.title.length)[0];
      if (!target) {
        loose.set(key, target = block(file.id, { title: file.title || file.name, studios: [], genres: [], aliases: [], fansubs: [],
          synopsis: '' }, null));
        blocks.push(target);
      }
    } else if (!matched.has(target) && file.title.length > 2 && foldName(file.title) !== foldName(target.title)) {
      (target.otherNames ??= new Set()).add(file.title);
    }
    // A repeated upload of the same video is listed once.
    if (file.copy && target.files.some(other => other.copy === file.copy)) continue;
    target.files.push(file);
  }
  adoptExtrasAbove(blocks, under);
  blocks.sort((a, b) => a.id - b.id);

  for (const item of blocks) {
    const previous = new Map();
    item.unordered = item.files.some(file => {
      // Films and extras are numbered apart from the episodes, and so is each title a release group uses.
      if (file.episode === undefined || saysFilm(file.name) || extraWords.test(file.name.replace(/_/gu, ' '))) return false;
      const key = (file.fansub ?? '') + '/' + (file.season ?? '') + '/' + foldName(file.title) + '/' + encoding(file.name);
      const last = previous.get(key);
      previous.set(key, file.episode);
      return last !== undefined && file.episode < last;
    });
    item.files.sort(order);
    for (const file of item.files) {
      delete file.copy;
      delete file.extra;
    }
    Object.assign(item, seasonOf(item.title), { title: item.title });
    item.edition ??= ['OVA', 'ONA', 'SPECIAL', 'MOVIE'].includes(item.sheet.format) ? item.sheet.format : undefined;
  }

  // "Kimetsu no Yaiba: Yuukaku-hen" is filed with "Kimetsu no Yaiba" when that work is also in the topic.
  const bases = blocks.map(item => item.base).sort((a, b) => a.length - b.length);
  for (const item of blocks) {
    if (rebuildFilm(item.title)) {
      item.work = 'evangelion-rebuild';
      item.workTitle = 'Evangelion';
      item.edition = 'MOVIE';
      continue;
    }
    const parent = bases.find(base => base.length < item.base.length && item.base.toLowerCase().startsWith(base.toLowerCase()) &&
      /^\s*[:\-–!?]/u.test(item.base.slice(base.length)));
    item.work = foldName(parent ?? item.base) || compactName(item.title);
    item.workTitle = parent ?? item.base;
  }
  return blocks;
}

export function seriesSummary(item) {
  const { sheet, files } = item;
  const fansubs = [...new Set([...files.map(file => file.fansub), ...sheet.fansubs].filter(Boolean)
    .map(fansubName))].slice(0, 8);
  const aliases = [...new Set([...sheet.aliases, ...(item.otherNames ?? [])])].slice(0, 6);
  return { id: item.id, title: item.title, work: item.work, workTitle: item.workTitle,
    ...(sheet.sheetTitle && sheet.sheetTitle !== item.title && { sheetTitle: sheet.sheetTitle }),
    ...(sheet.malId && { malId: sheet.malId }), ...(sheet.format && { format: sheet.format }),
    ...(sheet.year && { year: sheet.year }), ...(sheet.episodes && { episodes: sheet.episodes }),
    ...(sheet.score && { score: sheet.score }), ...(sheet.status && { status: sheet.status }),
    ...(item.season !== undefined && { season: item.season }), ...(item.part !== undefined && { part: item.part }),
    ...(item.edition && { edition: item.edition }), studios: sheet.studios, genres: sheet.genres, aliases,
    fansubs, files: files.length, size: files.reduce((total, file) => total + (file.size ?? 0), 0),
    cover: item.cover, unordered: item.unordered, ...(item.duplicates?.length && { duplicates: item.duplicates.slice(0, 8) }) };
}
