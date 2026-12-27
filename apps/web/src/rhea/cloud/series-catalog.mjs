// How the library is shown as works: grouping, search and letters. The same rules as the Android app
// (SeriesCatalog.kt), so both screens answer a query alike. Pure functions.

export const normalizeName = text => String(text ?? '').normalize('NFKD').replace(/\p{Mn}+/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const compactTitle = text => normalizeName(text).replaceAll(' ', '');

// One spelling for the ways release names romanize the same title.
export const foldName = text => compactTitle(text).replace(/^gotoubun/u, '5toubun').replace(/comedy/gu, 'come')
  .replace(/ou/gu, 'o').replace(/uu/gu, 'u');

// Explicit title identities, not fuzzy franchise matches: each Rebuild film is a distinct edition.
const rebuildTitles = [
  ['Evangelion Movie 1: Jo', 'Evangelion Shin Movie: Jo', 'Evangelion Shin: Jo', 'Evangelion Shin Gekijouban: Jo',
    'Evangelion: 1.0 You Are (Not) Alone', 'Evangelion: 1.11 You Are (Not) Alone', 'Evangelion 1.0', 'Evangelion 1.11'],
  ['Evangelion Movie 2: Ha', 'Evangelion Shin Movie: Ha', 'Evangelion Shin: Ha', 'Evangelion Shin Gekijouban: Ha',
    'Evangelion: 2.0 You Can (Not) Advance', 'Evangelion: 2.22 You Can (Not) Advance', 'Evangelion 2.0', 'Evangelion 2.22'],
  ['Evangelion Movie 3: Q', 'Evangelion Movie 3: Kyuu', 'Evangelion Shin Movie: Kyuu', 'Evangelion Shin: Kyuu',
    'Evangelion Shin Movie: Q', 'Evangelion Shin Gekijouban: Q', 'Evangelion Shin Gekijouban: Kyuu',
    'Evangelion: 3.0 You Can (Not) Redo', 'Evangelion: 3.33 You Can (Not) Redo', 'Evangelion 3.0', 'Evangelion 3.33'],
  ['Evangelion: 3.0+1.0 Thrice Upon a Time', 'Evangelion Movie 4: Shin Evangelion Gekijouban',
    'Shin Evangelion Movie', 'Shin Evangelion Gekijouban', 'Evangelion 3.0+1.01', 'Evangelion 3.0+1.0'],
];
const rebuildNames = new Map(rebuildTitles.flatMap((names, index) =>
  names.map(name => [foldName(name), index])));
export const rebuildFilm = title => {
  const name = String(title ?? '').replace(/\s*\((?:19|20)\d{2}\)\s*$/u, '');
  const index = rebuildNames.get(foldName(name));
  if (index !== undefined) return index + 1;
  // Release titles can use the English Rebuild prefix and home-video version.
  // Require an explicit version at the beginning of the title; never use a loose franchise match.
  const version = /^\s*[-–—]?\s*(?:rebuild[ ._]+of[ ._]+)?evangelion[ ._:]+(3[._ ]0\s*\+\s*1[._ ]0[1]?|1[._ ](?:0|11)|2[._ ](?:0|22)|3[._ ](?:0|33))(?=$|[ ._:\-–—(\[])/iu.exec(name)?.[1];
  return version ? (version.includes('+') ? 4 : Number(version[0])) : undefined;
};
const canonicalTitle = title => {
  const film = rebuildFilm(title);
  if (film) return rebuildTitles[film - 1][0];
  if (foldName(title) === foldName('Garupa Pico Oomori')) return 'BanG Dream! Garupa Pico Oomori';
  return title;
};

export const infoKey = item => item.malId ? String(item.malId) : 't:' + compactTitle(item.title);

export function letterOf(topicTitle) {
  const name = String(topicTitle).replace(/\s*\[\s*new\s*\]\s*$/iu, '').trim();
  if (/^numbers/iu.test(name)) return '0–9';
  const letter = /^(?:letter|letra)\s+(\S)$/iu.exec(name)?.[1].toUpperCase() ?? name;
  // The B shelf is named with a beta.
  return letter === '\u0392' ? 'B' : letter;
}

// The files of one entry by release group, in the order they arrive.
export function byFansub(files) {
  const groups = new Map();
  for (const file of files) {
    const key = file.fansub ?? '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }
  return [...groups];
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const entryOrder = (a, b) => (rebuildFilm(a.title) && rebuildFilm(b.title) ? rebuildFilm(a.title) - rebuildFilm(b.title) : 0) ||
  Number(Boolean(a.edition)) - Number(Boolean(b.edition)) ||
  (a.season ?? 1) - (b.season ?? 1) || (a.year ?? 9999) - (b.year ?? 9999) || (a.part ?? 0) - (b.part ?? 0) ||
  compare(a.title.toLowerCase(), b.title.toLowerCase()) || a.id - b.id;

// A shared character or an adaptation does not make two entries the same work.
const unrelated = new Set(['character', 'other', 'adaptation']);

// Entries of the same title, or that MyAnimeList relates to each other, are one work.
export function groupWorks(series, info = () => undefined) {
  const parent = series.map((_, index) => index);
  const root = index => {
    let at = index;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]];
      at = parent[at];
    }
    return at;
  };
  const join = (a, b) => { parent[root(a)] = root(b); };
  const byWork = new Map();
  const byMal = new Map();
  series.forEach((item, index) => {
    if (byWork.has(item.work)) join(byWork.get(item.work), index);
    byWork.set(item.work, index);
    if (!item.malId) return;
    if (byMal.has(item.malId)) join(byMal.get(item.malId), index);
    byMal.set(item.malId, index);
  });
  series.forEach((item, index) => {
    for (const relation of info(item)?.relations ?? []) {
      if (!unrelated.has(relation.type) && byMal.has(relation.id)) join(byMal.get(relation.id), index);
    }
  });
  const groups = new Map();
  series.forEach((item, index) => {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  return [...groups.values()].map(members => {
    const entries = [...members].sort(entryOrder);
    return { key: String(entries[0].id), title: entries[0].workTitle, entries };
  }).sort((a, b) => compare(normalizeName(a.title), normalizeName(b.title)));
}

const editions = { OVA: 'OVA', ONA: 'ONA', SPECIAL: 'Especial', MOVIE: 'Filme' };

export function entryLabel(item, siblings) {
  const name = editions[item.edition] ?? (item.season !== undefined ? item.season + 'ª temporada' :
    siblings.some(other => (other.season ?? 0) > 1) &&
      siblings.filter(other => other.season === undefined && !other.edition).length === 1 ? '1ª temporada' : 'Série');
  return item.part !== undefined ? name + ' · parte ' + item.part : name;
}

export const entryIssues = item => [
  !item.cover && 'sem capa',
  item.cover && !item.malId && 'sem ficha do MAL',
  item.files === 0 && 'capa sem arquivos',
  item.unordered && 'arquivos fora de ordem no Telegram',
  item.duplicates?.length && 'capa repetida',
].filter(Boolean);

const seasonForms = [
  /(?<![\p{L}\p{N}])(\d{1,2}) ?(?:a |o )?(?:temporada|temp)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:temporada|temp|season) ?(\d{1,2})(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(\d{1,2})(?:st|nd|rd|th) season(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])s(\d{1,2})(?![\p{L}\p{N}])/u,
];
const editionWords = new Map(Object.entries({ ova: 'OVA', ovas: 'OVA', ona: 'ONA', filme: 'MOVIE', filmes: 'MOVIE',
  movie: 'MOVIE', especial: 'SPECIAL', especiais: 'SPECIAL', special: 'SPECIAL' }));

function parseQuery(text) {
  let rest = normalizeName(text);
  let season;
  for (const form of seasonForms) {
    const found = form.exec(rest);
    if (!found) continue;
    season = Number(found[1]);
    rest = (rest.slice(0, found.index) + rest.slice(found.index + found[0].length)).trim();
    break;
  }
  let edition;
  let year;
  const words = rest.split(' ').filter(word => {
    if (!word) return false;
    if (editionWords.has(word)) { edition = editionWords.get(word); return false; }
    if (/^(?:19|20)\d\d$/u.test(word)) { year = Number(word); return false; }
    return true;
  });
  return { season, edition, year, words, whole: words.join('') };
}

// True when the words differ by at most `limit` letters added, removed, changed or swapped with a neighbor.
function close(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return false;
  let before = [];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row;
    row = next;
  }
  return row[b.length] <= limit;
}

function found(word, haystack) {
  // Short words and numbers match only from the start of a word: "on" is not inside "Bond".
  if (haystack.some(other => other.startsWith(word))) return true;
  if (word.length < 3 || /^\d+$/u.test(word)) return false;
  if (haystack.some(other => other.includes(word))) return true;
  const limit = word.length >= 9 ? 2 : word.length >= 5 ? 1 : 0;
  return limit > 0 && haystack.some(other => close(word, other, limit) ||
    (other.length > word.length && close(word, other.slice(0, word.length), limit)));
}

// How well one entry answers the query: undefined when it does not.
function score(item, work, query, record) {
  if (query.season !== undefined) {
    const season = item.season ?? (item.edition ? undefined : 1);
    if (season !== query.season) return undefined;
  }
  if (query.edition && item.edition !== query.edition) return undefined;
  if (query.year && item.year !== query.year) return undefined;
  if (!query.words.length) return 1;
  const titles = [...new Set([item.title, item.sheetTitle, work.title, ...(item.aliases ?? []), ...(record?.titles ?? [])]
    .filter(Boolean).map(normalizeName))];
  const names = titles.map(title => title.replaceAll(' ', ''));
  if (names.includes(query.whole)) return 100;
  if (names.some(name => name.startsWith(query.whole))) return 80;
  if (query.whole.length >= 3 && names.some(name => name.includes(query.whole))) return 60;
  const words = titles.flatMap(title => title.split(' '));
  if (query.words.every(word => found(word, words))) return 40;
  const facts = [...(item.studios ?? []), ...(item.genres ?? []), ...(item.fansubs ?? []), String(item.year ?? '')]
    .flatMap(fact => normalizeName(fact).split(' '));
  return query.words.every(word => found(word, words) || found(word, facts)) ? 20 : undefined;
}

// Works answering the text, best first. `hits` are the entries of a work that answered it.
export function searchWorks(works, text, info = () => undefined) {
  const query = parseQuery(text);
  if (!query.words.length && query.season === undefined && !query.edition && !query.year) {
    return works.map(work => ({ work, hits: [] }));
  }
  return works.flatMap(work => {
    const scored = work.entries.map(item => ({ id: item.id, score: score(item, work, query, info(item)) }))
      .filter(entry => entry.score !== undefined);
    return scored.length ? [{ work, hits: scored.map(entry => entry.id),
      best: Math.max(...scored.map(entry => entry.score)) }] : [];
  }).sort((a, b) => b.best - a.best).map(({ work, hits }) => ({ work, hits }));
}

const yearNote = /\s*\(((?:19|20)\d{2})\)\s*$/u;

// The title to ask MyAnimeList for, and the year a release name added to it: "Aurora (2008)".
export function searchTitle(title) {
  const year = yearNote.exec(title);
  return year ? { name: canonicalTitle(title.slice(0, year.index).trim()), year: Number(year[1]) } : { name: canonicalTitle(title) };
}

// The answer whose name is the title; the year decides between two of the same name.
export function exactCandidate(title, candidates, aliases = []) {
  const { name, year } = searchTitle(title);
  const film = rebuildFilm(title);
  if (film) {
    const matches = candidates.filter(candidate => (candidate.titles ?? []).some(other => rebuildFilm(other) === film) &&
      (!year || !candidate.year || candidate.year === year));
    return matches.length === 1 ? matches[0] : undefined;
  }
  // The entry's own title decides first; another name of it only when no answer has the title.
  for (const names of [[name, title], aliases]) {
    const wanted = new Set(names.flatMap(value => [foldName(value), foldName(canonicalTitle(value))]).filter(Boolean));
    const named = candidates.filter(candidate => (candidate.titles ?? []).some(other => wanted.has(foldName(other))));
    if (named.length) return named.find(candidate => year && candidate.year === year) ?? named[0];
  }
  return undefined;
}
