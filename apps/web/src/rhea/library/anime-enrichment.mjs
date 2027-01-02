import { compareTitleOrder, parseEpisodeLabel, titleKey, titleSortKey } from './catalog.mjs';
import { forumId, forumLetter } from './forum-contract.mjs';
import { archivePart, canonicalReleaseName, movieTitle, releaseFansub, stripFansubPrefix } from './forum-names.mjs';

const filenameTitle = /^(?:\[[^\[\]]+\]\s*)*([^\[\]]+?)[ ._-]+[ST]\d{1,3}[ ._-]*E\d{1,4}(?=$|[^\p{L}\p{N}]|V\d)/iu;
const numberedFansubTitle = /^(?:\[[^\[\]]+\][ ._-]*)+([^\[\]]+?)[ _-]+(?:(?:E|EP)[ ._-]*)?(\d{1,3})(?:v[1-9]\d?)?(?:[ ._-]+Final)?(?:[ ._-]*\[[^\[\]]+\])*[ ._-]*\.(?:mkv|mp4|avi|webm)$/iu;
const numberedTitle = /^([^\[\]]+?)\s+-\s+(?:(?:E|EP)[ ._-]*)?(\d{1,3})(?:v[1-9]\d?)?(?:[ ._-]*\[[^\[\]]+\])*[ ._-]*\.(?:mkv|mp4|avi|webm)$/iu;
const episodeOnly = /^(?:\[[^\[\]]+\][ ._-]*)*(?:E|EP[ ._-]*)?(\d{1,3})(?:v[1-9]\d?)?(?:[ ._-]*\[[^\[\]]+\])*[ ._-]*\.(?:mkv|mp4|avi|webm)$/iu;
const seriesCaption = /^Series:[ \t]*(.{1,120}?)(?:[ \t]*\||\s*$)/iu;
const titleFromFilename = filename => filename?.match(filenameTitle)?.[1]?.replace(/[_.]+/g, ' ').trim();
const order = (a, b) => (a.season ?? Infinity) - (b.season ?? Infinity) ||
  (a.episode ?? Infinity) - (b.episode ?? Infinity) || (a.part ?? 0) - (b.part ?? 0) || a.id - b.id;
const seasonValue = value => Number.isInteger(value) ? 'T' + String(value).padStart(2, '0') : '';
const episodeValue = value => Number.isFinite(value) ? 'E' + String(value).padStart(2, '0') : '';
const slotKey = ({ season, episode, part }) => [season, episode, part ?? 0].join('/');
const videoExtension = /\.(?:mkv|mp4|avi|webm)$/iu;
const kokoroConnect = 'Kokoro Connect';
const michiRandom = 'Kokoro Connect: Michi Random';
const kokoroSpecial = /^(?:kokoro[ ._-]*connect[ :._-]*(?:michi[ ._-]*random|ova|specials?|especiais)|michi[ ._-]*random)$/iu;
const kokoroDiscEpisode = /(?:^|[^\p{L}\p{N}])kokoro[ ._-]*connect(?:[ :._-]+(michi[ ._-]*random|ova|specials?|especiais))?[ ._-]+(?:ep?)?(\d{1,2})(?=$|[^\p{L}\p{N}]|v\d)/iu;

export const sortAnimeEpisodes = posts => [...posts].sort(order);

// Underscore releases such as "#Group_Title_Words_12_Final_BD_1920x1080_HEVC_10Bit_6C697CD8.mkv":
// strip the group tag and the technical tail, then read the last number as the episode.
const releaseTail = /^(?:\d{3,4}x\d{3,4}|\d{3,4}p|bd(?:rip)?|blu-?ray|web(?:-?dl|rip)?|dvd(?:rip)?|hevc|x26[45]|h\.?26[45]|avc|\d{1,2}bit|flac|aac|ac3|eac3|opus|dual|multi|final|end|(?:flac|aac|opus)?[0-9a-f]{8})$/iu;

const normalizeCodec = value => value.replace(/(^|_)(E?AC)_3(?=_|$)/giu, (_match, separator, codec) => separator + codec + '3');

// A release can carry only an edition marker, without an episode number or a Markdown match.
const extraMarker = /^(.*?)\s*(?:(?:[. _–—:-]+|[[(]\s*)(OVA|OAD|ONA|Specials?|Especia(?:l|is)))(?:[ _.-]+(\d{1,2})(?:v\d+)?)?(?=$|[ ._\])[(–—:-])/iu;
export function releaseExtra(label) {
  const text = label.normalize('NFKC').replace(videoExtension, '');
  const match = extraMarker.exec(text);
  const [, base, marker, number] = match ?? [];
  if (!base || !/\p{L}/u.test(base.replace(/^\[[^\[\]]+\]/u, ''))) return;
  const rest = text.slice(match[0].length).replace(/^\s*[\])]/u, '').trim();
  if (!/^[:–—]/u.test(rest) && rest.replace(/\[[^\]]*\]|\([^)]*\)/gu, '').split(/[ ._-]+/u)
    .some(token => token && !releaseTail.test(token))) return;
  const type = /^(?:ova|oad)$/iu.test(marker) ? 'OVA' : /^ona$/iu.test(marker) ? 'ONA' : 'Special';
  const title = base.replace(/^(?:\[[^\[\]]+\][ ._-]*)+/u, '').replace(/[_.]+/gu, ' ').trim();
  const season = /(?:^|\s)(?:[ST](\d{1,2})|(?:Season|Temporada)\s+(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+Season)$/iu.exec(title);
  return { type, title: title + ' ' + type, work: season ? title.slice(0, season.index).trim() : title,
    ...(number && { number: Number(number) }),
    ...(season && { season: Number(season.slice(1).find(Boolean)) }) };
}

function underscoreRelease(normalized) {
  const base = normalizeCodec(normalized.replace(videoExtension, ''));
  if (/[\[\]()]/u.test(base) || !base.includes('_')) return null;
  const tokens = base.replace(/^#[^_\s]+[_\s]+/u, '').split(/[_\s]+/u).filter(Boolean);
  while (tokens.length > 2 && tokens.at(-1).split('+').every(tag => releaseTail.test(tag))) tokens.pop();
  const episode = /^(?:E|EP)?(\d{1,3})(?:v[1-9])?$/iu.exec(tokens.at(-1) ?? '');
  const title = tokens.slice(0, -1).join(' ');
  if (!episode || !/\p{L}/u.test(title) || /(?:^|\s)[ST]?\d{1,3}$/iu.test(title)) return null;
  return { title, episode: Number(episode[1]) };
}

// Only a known release prefix and an explicit encoding suffix qualify an unnumbered underscore filename.
function unnumberedRelease(filename, reference) {
  // "Title_BD_1080p_part2.rar" arrives here with the part still in its name.
  const base = filename.replace(videoExtension, '').replace(/_part\d{1,2}$/iu, '');
  if (!base.includes('_') || !releaseFansub(base, reference)) return;
  const label = normalizeCodec(stripFansubPrefix(base, reference));
  const tokens = label.split(/_+/u).filter(Boolean);
  const length = tokens.length;
  while (tokens.length > 1 && releaseTail.test(tokens.at(-1))) tokens.pop();
  if (tokens.length >= 2 && tokens.length < length && !/^\d+$/u.test(tokens.at(-1))) return movieTitle(tokens.join(' '));
  // A name cut short for every episode of a listed release still proves the work, not which episode each file is.
  return reference?.runSeries?.(filename);
}

// Release names from the Markdown also write "Title S2 - 03" or "Title - 19 [BD]": read them only for a name
// the reference confirmed, never for an arbitrary filename.
function referenceEpisode(name) {
  const text = name.normalize('NFKC').replace(/\.(?:mkv|mp4|avi|webm)$/iu, '').replace(/_/gu, ' ');
  const seasonal = /(?:^|[ ._])S(\d{1,2})[ ._]*[-–][ ._]*(?:E|EP)?(\d{1,4})(?:v\d)?(?=$|[^\p{L}\p{N}])/iu.exec(text);
  if (seasonal) return { season: Number(seasonal[1]), episode: Number(seasonal[2]) };
  const plain = [...text.matchAll(/ [-–] (?:E|EP)?(\d{1,4})(?:v\d)?(?=$|[ ._\[(])/giu)];
  if (plain.length === 1) return { episode: Number(plain[0][1]) };
  // "Kono Subarashii Sekai ni Shukufuku wo! 2 01 [1920x1080]": the number right before the technical tags.
  const tail = /^(?:\[[^\]]*\]\s*)?[^\[\]()]*?\s(?:E|EP)?(\d{1,4})(?:v\d)?(?:\s+(?:END|FINAL))?\s*[\[(]/iu.exec(text);
  return tail ? { episode: Number(tail[1]) } : {};
}

// A film or special without an episode number: "Title (1984) [1080p].mkv".
const yearTitled = /^(?:\[[^\[\]]+\][ ._-]*)*([^\[\]()]+?)[ ._-]*[(\[](?:19|20)\d{2}[)\]]/iu;

// "Title S2 - 03" states its season: the number before the dash is not part of an episode range.
const seasonDashEpisode = /^(?:\[[^\[\]]+\][ ._-]*)*([^\[\]()]+?)[ ._]+S(\d{1,2})[ ._]+[-–][ ._]+(\d{1,3})(?:v\d)?(?=$|\.(?:mkv|mp4|avi|webm)$|[ ._]*[\[(])/iu;
// "[Group] Title 2 - 06": one digit ending the title before a two-digit episode is the sequel number, not a range.
const sequelDashEpisode = /^(?:\[[^\[\]]+\][ ._-]*)+([^\[\]()]+? [2-9]) - (\d{2})(?:v\d)?(?:[ ._-]*\[[^\[\]]+\])*[ ._-]*\.(?:mkv|mp4|avi|webm)$/iu;
// "Group_Subs_T02_E03_Title_BD_1080p": the work is named after the episode, what precedes it names the groups.
const episodeBeforeTitle = /^.*?subs?\b.*?[_ .]+[ST](\d{1,2})[_ .]+E(\d{1,3})(?:v\d)?[_ .]+(.+?)(?:\.(?:mkv|mp4|avi|webm))?$/iu;

function namedSeasonEpisode(normalized) {
  const dashed = seasonDashEpisode.exec(normalized);
  if (dashed) return { title: dashed[1].replace(/[_.]+/g, ' ').trim(), season: Number(dashed[2]), episode: Number(dashed[3]) };
  const sequel = sequelDashEpisode.exec(normalized);
  if (sequel) return { title: sequel[1].replace(/[_.]+/g, ' ').trim(), episode: Number(sequel[2]) };
  const leading = episodeBeforeTitle.exec(normalized.replace(/_/g, ' '));
  if (!leading) return null;
  const tokens = leading[3].split(/ +/u);
  while (tokens.length > 1 && releaseTail.test(tokens.at(-1))) tokens.pop();
  // "T02 … Title 2" says the season twice; the title proper is the one the other seasons share.
  if (tokens.length > 1 && Number(leading[1]) > 1 && tokens.at(-1) === String(Number(leading[1]))) tokens.pop();
  const title = tokens.join(' ');
  return /\p{L}/u.test(title) ? { title, season: Number(leading[1]), episode: Number(leading[2]) } : null;
}

function numberedFansubEpisode(filename) {
  // "_17_V2_" is the second version of episode 17.
  const normalized = filename.normalize('NFKC').replace(/_(\d{1,3})_(v[1-9])(?=_)/giu, '_$1$2');
  if (/\d+[ ._-]*[-–+&][ ._-]*(?:EP?)?\d/iu.test(normalized)) return null;
  const match = numberedFansubTitle.exec(normalized) ?? numberedTitle.exec(normalized);
  if (!match) return underscoreRelease(normalized);
  if (!/\p{L}/u.test(match[1]) || /(?:^|[ ._-])[ST]?\d{1,3}$/i.test(match[1])) return null;
  return { title: match[1].replace(/[_.]+/g, ' ').trim(), episode: Number(match[2]) };
}

function yearTitle(filename) {
  const title = yearTitled.exec(filename.normalize('NFKC'))?.[1]?.replace(/[_.]+/g, ' ').trim();
  return title && /\p{L}/u.test(title) && title.length <= 120 ? title : undefined;
}

function coverHeading(value) {
  const text = value?.trim().replace(/\s*\[\s*\d+(?:[.,]\d+)?\s*(?:[KMGT]i?B|bytes)\s*\]\s*$/iu, '').trim();
  return text && text.length <= 120 && /\p{L}/u.test(text) && !/[\r\n]|https?:\/\/|\bfansub\b/iu.test(text) ? text : undefined;
}

function workHeading(value, reference, filename) {
  if (!value) return undefined;
  const heading = stripFansubPrefix(value, reference);
  const tag = /^\[([^\[\]]+)\][ ._-]*([^\s].*)$/u.exec(heading);
  if (!tag) return heading;
  const [, name, title] = tag;
  const flat = name + ' ' + title;
  // A title can itself contain brackets. Strip a leading tag only when the reference or release confirms it.
  const release = filename && releaseFansub(filename, reference);
  return (release && titleKey(release) === titleKey(name)) || stripFansubPrefix(flat, reference) === title ? title : heading;
}

function matchedTitle(match, detected, filename) {
  if (match.film) return match.series;
  if (match.edition) {
    return detected || filename.replace(videoExtension, '').replace(/^(?:\[[^\[\]]+\][ ._-]*)+/u, '')
      .replace(/(?:[ ._-]*\[[^\[\]]+\])+[ ._-]*$/u, '').replace(/[_.]+/gu, ' ').trim() || match.series;
  }
  // Some sections use a series heading such as "K-On" and an official spelling with punctuation in the filename.
  return detected && titleSortKey(detected) === titleSortKey(match.series) ? detected : match.series;
}

export function episodeLabel({ season, episode, part }) {
  const label = seasonValue(season) + episodeValue(episode);
  return label && (Number.isFinite(episode) ? label : label + ' · episódio a conferir') +
    (part ? ' · Parte ' + part : '') || 'Episódio a conferir';
}

// The same work kept in two or three fansubs ("Kokoro ga Sakebitagatterunda" by Hacchi, KouhaiSub and FênixFansub):
// when releases cover the same episodes (or the same whole film), each fansub is its own block, one after the other,
// instead of one block with interleaved duplicates. Fansubs that complete each other's episodes stay together.
function splitReleases(groups, reference) {
  for (const [key, group] of [...groups]) {
    const byFansub = new Map();
    for (const post of group.posts) {
      const fansub = releaseFansub(post.referenceName ?? post.filename, reference) ?? '';
      if (!byFansub.has(fansub)) byFansub.set(fansub, []);
      byFansub.get(fansub).push(post);
    }
    if (byFansub.size < 2) continue;
    const covered = [...byFansub.values()].map(posts => new Set(posts.map(post =>
      Number.isFinite(post.episode) ? (post.season ?? '') + '/' + post.episode : 'whole')));
    if (!covered.some((items, index) => covered.slice(index + 1).some(other => [...items].some(item => other.has(item))))) continue;
    groups.delete(key);
    for (const [fansub, posts] of byFansub) {
      const releaseKey = JSON.stringify([...JSON.parse(key), fansub]);
      groups.set(releaseKey, { ...group, key: releaseKey, posts, ...(fansub && { release: fansub }), releases: byFansub.size });
    }
  }
}

// Two encodes by one fansub ("… - 01 [BD 1080p HEVC DUAL]" and "…_01_[1920x1080][BDRIP][Hi10p]") are two versions:
// what is left of the name without the episode, the checksum and the version mark tells them apart.
const versionKey = post => {
  const name = (post.referenceName ?? post.filename).normalize('NFKC').replace(videoExtension, '')
    .replace(/[0-9A-F]{8}(?=$|[^\p{L}\p{N}])/gu, ' ').replace(/(?<![\p{L}\p{N}])(?:v\d|final|fim|end)(?![\p{L}\p{N}])/giu, ' ');
  const number = new RegExp('(?<![\\p{L}\\p{N}])(?:ep?)?0*' + post.episode + '(?:v\\d)?(?![\\p{L}\\p{N}])', 'iu');
  return name.replace(/_/gu, ' ').replace(number, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
};
// The files of each version in episode order, or nothing when the names do not prove where each file belongs.
export function episodeVersions(posts) {
  const repeats = list => new Set(list.map(slotKey)).size !== list.length;
  if (!posts.every(post => Number.isFinite(post.episode)) || !repeats(posts)) return undefined;
  const versions = new Map();
  for (const post of posts) {
    const version = versionKey(post);
    if (!versions.has(version)) versions.set(version, []);
    versions.get(version).push(post);
  }
  const lists = [...versions.values()];
  return lists.length < 2 || lists.some(list => list.length < 2 || repeats(list)) ? undefined : lists.map(sortAnimeEpisodes);
}

export function groupTopicDocuments(posts, reference, { unordered = false, linkedTitles } = {}) {
  const groups = new Map();
  const sections = [];
  const albumGroups = new Map();
  let unassigned = 0;
  const unassignedPosts = [];
  const conflicts = [];
  let section;
  // "Fansub [size]" replying to a cover announces that this release of the covered work follows.
  let announced;
  for (const post of [...posts].sort((a, b) => a.id - b.id)) {
    const firstLine = post.caption?.split(/\r?\n/u, 1)[0] ?? '';
    const caption = seriesCaption.exec(firstLine)?.[1]?.trim();
    const captionMetadata = unordered && caption && firstLine.includes('|') ?
      parseEpisodeLabel(firstLine.split('|').at(-1)) : {};
    const captionTitle = workHeading(caption, reference, post.filename);
    if (post.kind === 'cover' || (post.kind === 'note' && captionTitle)) {
      const explicit = captionTitle || (post.kind === 'cover' ? workHeading(coverHeading(post.heading), reference) : undefined);
      const hasSheet = post.kind === 'cover' && /(?:^|\n)Ficha técnica\b/iu.test(post.caption ?? '');
      const hint = explicit || (post.kind === 'cover' ? workHeading(coverHeading(hasSheet ? firstLine : post.caption), reference) : undefined);
      if (hint) sections.push({ id: post.id, title: hint, trusted: Boolean(explicit || hasSheet || post.declaredSize),
        ...(unordered && { kind: post.kind, season: captionMetadata.season }) });
      section = !unordered && explicit ? sections.at(-1) : undefined;
    }
    if (unordered && post.kind !== 'document') {
      const covered = post.kind === 'note' && !captionTitle && sections.find(item => item.id === post.replyToId);
      const fansub = covered && /^(.+?) Fansubs?\b/iu.exec(post.heading ?? firstLine)?.[1];
      announced = fansub ? { fansub: titleKey(fansub), title: covered.title } : undefined;
    }
    if (post.kind !== 'document') continue;
    const filename = post.filename ?? '';
    const match = reference?.match(filename);
    const exact = match?.reason === 'exact' && match.series ? match : undefined;
    const canonical = canonicalReleaseName(filename, exact);
    // An archive part is read as the video it carries; its part number orders the pieces of one release.
    const archive = archivePart(filename);
    const asVideo = name => {
      const { base } = archivePart(name);
      return archive.archive && !videoExtension.test(base) ? base + '.mkv' : base;
    };
    const parsedName = asVideo(filename);
    const label = stripFansubPrefix(asVideo(canonical ?? filename), reference);
    const metadata = parseEpisodeLabel(label);
    if (archive.part !== undefined && metadata.part === undefined) metadata.part = archive.part;
    if (exact?.episode !== undefined && metadata.episode === undefined) metadata.episode = exact.episode;
    const extra = (reference || captionTitle) && videoExtension.test(label) ? releaseExtra(label) : undefined;
    const seasonal = extra ? null : namedSeasonEpisode(parsedName.normalize('NFKC'));
    if (seasonal) {
      metadata.season ??= seasonal.season;
      metadata.episode ??= seasonal.episode;
    }
    const numbered = !extra && metadata.episode === undefined ? numberedFansubEpisode(label) : null;
    if (numbered) metadata.episode = numbered.episode;
    if (extra?.number !== undefined && metadata.episode === undefined) metadata.episode = extra.number;
    if (!extra && metadata.episode === undefined && canonical) {
      const named = referenceEpisode(asVideo(canonical));
      if (named.episode !== undefined) {
        metadata.episode = named.episode;
        if (named.season !== undefined && metadata.season === undefined && !numbered) metadata.season = named.season;
      }
    }
    const seasonHint = exact?.season ?? extra?.season;
    if (metadata.season === undefined && seasonHint !== undefined) metadata.season = seasonHint;
    // A clearly named standalone video can be searched even when the Markdown has no entry for it.
    const standalone = !exact && !section && metadata.episode === undefined &&
      (videoExtension.test(label) || archive.archive) &&
      !/\b(?:ovas?|oads?|specials?|especiais|extra|spin[ -]?off)\b/iu.test(label) &&
      (/(?:\b(?:movies?|filmes?|films?)\b|[\[(](?:19|20)\d{2}[\])]|[\[(](?:\d{3,4}p|bd(?:rip)?|blu-?ray|web(?:-?dl|rip)?)(?:[^\])]*[\])]))/iu.test(label)) ?
      movieTitle(label) : unordered && !exact && metadata.episode === undefined
        ? unnumberedRelease(canonical ?? parsedName, reference) : undefined;
    const detected = extra?.title || seasonal?.title || numbered?.title || (metadata.episode !== undefined && titleFromFilename(label)) ||
      (metadata.episode === undefined && !section && yearTitle(label)) || standalone;
    const explicit = exact && matchedTitle(exact, detected, label);
    const disc = !exact?.film && kokoroDiscEpisode.exec(label);
    const discEpisode = disc ? Number(disc[2]) : undefined;
    const linked = linkedTitles?.get(post.id);
    const conflictingNumber = ['season', 'episode', 'part'].some(field =>
      metadata[field] !== undefined && captionMetadata[field] !== undefined && metadata[field] !== captionMetadata[field]);
    const conflictingSeason = linked?.season !== undefined && metadata.season !== undefined && linked.season !== metadata.season;
    const ownTitles = [exact?.series, exact?.title, explicit, disc && kokoroConnect, detected].filter(Boolean);
    if (unordered && (linked?.conflict || conflictingNumber || conflictingSeason || (captionTitle && ownTitles.length && !ownTitles.some(own =>
      titleSortKey(own) === titleSortKey(captionTitle))))) {
      const item = { id: post.id, filename, reason: 'conflicting_identity' };
      unassigned++;
      unassignedPosts.push(item);
      conflicts.push(item);
      continue;
    }
    for (const [field, value] of Object.entries(captionMetadata)) metadata[field] ??= value;
    if (linked && metadata.season === undefined) metadata.season = linked.season;
    // Only an archive the list does not know takes the announced work: its own name may be a translated title.
    const announcedTitle = announced && !exact && archive.archive && metadata.episode === undefined &&
      titleKey(releaseFansub(filename, reference) ?? '') === announced.fansub ? announced.title : undefined;
    const knownTitle = (explicit || announcedTitle || (disc && !disc[1] && kokoroConnect) || captionTitle || detected ||
      section?.title || linked?.title || '').trim();
    // This disc release can continue the TV numbering (14–17) or number Michi Random separately (01–04).
    const episode = discEpisode ?? metadata.episode;
    if (metadata.episode === undefined && episode > 0) metadata.episode = episode;
    const numberedSpecial = [14, 15, 16, 17].includes(episode);
    const michi = !exact?.film && (disc?.[1] || kokoroSpecial.test(knownTitle) ||
      (numberedSpecial && titleKey(exact?.series ?? knownTitle) === 'kokoro connect'));
    if (michi) {
      delete metadata.season;
      if (episode !== undefined) metadata.episode = numberedSpecial ? episode - 13 : episode;
    }
    const title = michi ? michiRandom : knownTitle;
    const numberedContext = section || (unordered && title ? { title } : undefined);
    if (metadata.episode === undefined && numberedContext && titleKey(title) === titleKey(numberedContext.title)) {
      const number = episodeOnly.exec(parsedName.normalize('NFKC'))?.[1];
      if (number !== undefined) metadata.episode = Number(number);
    }
    const edition = michi ? 'OVA' : exact?.edition ?? linked?.edition ?? extra?.type;
    const series = michi ? kokoroConnect : exact?.series ?? linked?.referenceSeries;
    // Every file of one Markdown edition (an "OVA 2" section, a "Movie") is one work, whatever its filename says.
    // Files the Markdown places under one work stay one work whatever their filenames say.
    const groupKey = title && JSON.stringify([titleKey(series ?? title, { foldDiacritics: false }),
      metadata.season ?? null, ...(edition ? [edition] : []),
      // Two "OVA 3" sections of one work are two works when only one of them carries a title.
      ...(edition && !michi && exact && !exact.film && exact.title ? [titleKey(exact.title, { foldDiacritics: false })] : [])]);
    if (post.albumId) {
      if (!albumGroups.has(post.albumId)) albumGroups.set(post.albumId, new Set());
      albumGroups.get(post.albumId).add(groupKey);
    }
    if (!groupKey) { unassigned++; unassignedPosts.push({ id: post.id, filename }); continue; }
    if (!groups.has(groupKey)) groups.set(groupKey, { key: groupKey, title, season: metadata.season, edition,
      referenceSeries: series, ...((michi || exact?.title || (!exact && extra)) &&
        { referenceTitle: michi ? michiRandom : exact?.title ?? extra.title }),
      ...(extra && { editionTitle: extra.title }),
      ...(michi && { coverTitles: ['Michi Random', 'Kokoro Connect OVA', 'Kokoro Connect Especiais', 'Kokoro Connect Specials'] }),
      ...((exact?.film || forumFilmSeries(title)) && { film: true }), posts: [] });
    const group = groups.get(groupKey);
    // Why a file has no Markdown name, so the plan can say it instead of leaving the file as Telegram shows it.
    const referenceReason = reference && !exact && match ? (match.truncated ? 'truncated' : match.reason) : undefined;
    group.posts.push({ id: post.id, filename, ...(canonical && canonical !== filename && { referenceName: canonical }),
      ...(referenceReason && { referenceReason }),
      albumId: post.albumId, sizeBytes: post.sizeBytes,
      protected: post.protected === true,
      ...(unordered && linked && { evidence: linked.evidence }),
      ...metadata });
  }
  joinUnlistedFiles(groups);
  splitReleases(groups, reference);
  for (const group of groups.values()) {
    group.posts.sort((a, b) => a.id - b.id);
    const slots = group.posts.filter(p => Number.isFinite(p.episode)).map(slotKey);
    group.duplicate = new Set(slots).size !== slots.length;
    group.missingEpisode = slots.length !== group.posts.length;
    group.albumReview = group.posts.some(post => post.albumId && albumGroups.get(post.albumId).size > 1);
    const albums = new Map();
    for (const post of group.posts) {
      if (!post.albumId) continue;
      const previous = albums.get(post.albumId);
      if (previous && order(previous, post) > 0) group.albumReview = true;
      albums.set(post.albumId, post);
    }
  }
  return { groups: [...groups.values()].sort((a, b) => compareTitleOrder(a.title, b.title) ||
    (a.season ?? 1) - (b.season ?? 1)), sections, unassigned, unassignedPosts, ...(unordered && { conflicts }) };
}

// A file the Markdown does not list joins the listed work that its siblings already name the same way:
// "Title!!" in the filenames can be "Title!!!" in the Markdown heading. The written title must be identical,
// so "K-On!" never joins "K-On!!".
function joinUnlistedFiles(groups) {
  // Underscore names lose the hyphen of "Takagi-san".
  const written = group => JSON.stringify([titleKey(group.title.replace(/-/gu, ' '), { foldDiacritics: false }), group.season ?? null,
    group.edition ?? null]);
  const listed = new Map();
  for (const group of groups.values()) {
    if (!group.referenceSeries) continue;
    listed.set(written(group), listed.has(written(group)) ? null : group);
  }
  for (const [key, group] of groups) {
    const work = !group.referenceSeries && listed.get(written(group));
    if (!work) continue;
    work.posts.push(...group.posts);
    groups.delete(key);
  }
}

// The 2022 film follows the regular Go-toubun no Hanayome series in the Telegram catalog.
export function forumFilmSeries(title) {
  const name = titleKey(title).replace(/[^\p{L}\p{N}]/gu, '');
  if (/^(?:5toubunnohanayomemovie|gotoubunnohanayomemovie|thequintessentialquintupletsmovie)(?:2022)?$/.test(name)) {
    return 'Go-toubun no Hanayome';
  }
}

export function forumTitleLetter(title) {
  // The cover may write the number ("5-toubun no Hanayome"); the owner keeps every season in G.
  if (forumFilmSeries(title) || /^(?:5|go)toubunnohanayome/u.test(titleKey(title).replace(/[^\p{L}\p{N}]/gu, ''))) return 'G';
  // "Gekijouban" only says it is a film: the work is filed under the name that follows it.
  const [initial = ''] = titleSortKey(String(title).replace(/^\s*gekijou[ -]?ban[\s:_-]+(?=\S)/iu, ''));
  if (/^[a-z]$/.test(initial)) return initial.toUpperCase();
  if (/^\p{Nd}$/u.test(initial)) return '#';
}

export function alphabeticDestination(letter, topics, sourceTopicId, role = 'letter') {
  if (!forumLetter(letter)) return { state: 'unsupported' };
  const matches = topics.filter(topic => {
    if (!forumId(topic.id) || topic.id === 1 || topic.hidden || typeof topic.title !== 'string') return false;
    const label = titleKey(topic.title).replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    const suffix = / *\[ *new *\]$/.exec(label);
    if ((suffix ? 'replacement' : 'letter') !== role) return false;
    const name = (suffix ? label.slice(0, suffix.index) : label)
      .replace(/^(?:letter|letra)(?:\s*[-–—:]\s*| )/, '').replace(/^("|')(.*)\1$/, '$2');
    return name.toUpperCase() === letter || (letter === 'B' && name === 'β') ||
      (letter === '#' && /^(?:numbers?|numeros?|(?:(?:numbers?|numeros?) )?0\s*[-–—]\s*9)$/.test(name));
  });
  // A closed topic is located but cannot receive files: it needs its own message, not "missing".
  const open = matches.filter(topic => !topic.closed);
  if (open.length > 1) return { state: 'ambiguous' };
  const [topic] = open;
  if (!topic) return { state: matches.length ? 'closed' : 'missing', ...(matches.length === 1 && { topic: matches[0] }) };
  return topic.id === sourceTopicId ? { state: 'source' } : { state: 'found', topic };
}

export function proposeAnimePreview(group, candidate, topics = []) {
  const title = candidate.titles[0];
  const letter = forumTitleLetter(title);
  const { topic: destination, state } = alphabeticDestination(letter, topics);
  const sorted = sortAnimeEpisodes(group.posts);
  const countMismatch = Number.isSafeInteger(candidate.episodes) && sorted.some(p => p.episode > candidate.episodes);
  const sized = sorted.filter(post => Number.isSafeInteger(post.sizeBytes) && post.sizeBytes >= 0);
  return { title, letter, destination: destination?.title, destinationTopicId: destination?.id,
    topicAmbiguous: state === 'ambiguous', countMismatch, sorted, sizedCount: sized.length,
    totalBytes: sized.reduce((total, post) => total + BigInt(post.sizeBytes), 0n),
    editionReview: Number.isInteger(group.season) && !['TV', 'TV_SHORT', 'ONA'].includes(candidate.format),
    caption: sorted.map(post => ({
      id: post.id,
      value: post.episode === undefined || countMismatch ? '' :
        [title, episodeLabel(post), candidate.year, candidate.studios[0]].filter(Boolean).join(' · '),
    })) };
}
