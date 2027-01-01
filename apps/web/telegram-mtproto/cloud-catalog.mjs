import { catalogTopicLimit, cloudName, cloudSeriesPage } from '../src/rhea/cloud/contract.mjs';
import { buildSeries, seriesSummary } from '../src/rhea/cloud/series.mjs';
import { alphabeticDestination, forumFilmSeries, groupTopicDocuments, releaseExtra } from '../src/rhea/library/anime-enrichment.mjs';
import { forumLetters } from '../src/rhea/library/forum-contract.mjs';
import { archivePart, releaseFansub, stripFansubPrefix } from '../src/rhea/library/forum-names.mjs';
import { cloudSession } from './cloud.mjs';

const metadataTtl = 30;
// A topic's series index is read page by page, so it is kept longer than a topic list.
const seriesTtl = 600;
const seriesPages = 40;
const isRequests = title => title.normalize('NFKC').trim().toLowerCase() === 'requests';
// A finished letter is renamed to the letter alone ("F"). "Letter F" is a topic that was never rebuilt.
const finalLetter = topic => {
  const title = topic.title.normalize('NFKC').trim().toUpperCase();
  return [...forumLetters].includes(title) ? title : undefined;
};
// One topic per letter: while a finished topic exists, its [NEW] draft stays out of the organized library.
const singleLetter = topics => {
  const finished = topics.filter(topic => topic.role === 'organized').map(finalLetter).filter(Boolean);
  return topics.map(topic => topic.role === 'organized' && !finalLetter(topic) &&
    finished.some(letter => alphabeticDestination(letter, [topic], undefined, 'replacement').topic) ?
    { ...topic, role: 'original' } : topic);
};
const topicRole = (source, topic) => {
  if (source !== 'archive') return source;
  if (isRequests(topic.title)) return 'requests';
  if (finalLetter(topic)) return 'organized';
  return [...forumLetters].some(letter => {
    const match = alphabeticDestination(letter, [topic], undefined, 'replacement');
    return Boolean(match.topic);
  }) ? 'organized' : 'original';
};

const editionMarker = /^(.+?)[ ._:(\[–—-]+(movies?|filmes?|films?|gekijouban|ovas?|oads?|onas?|specials?|especial|especiais)(?:[ ._-]+(\d{1,3})(?:v\d+)?)?(?=[ ._]*(?:$|[()[\]:–—-]))/iu;
const standaloneYear = /[[(](?:19|20)\d{2}[\])](?=[ ._]*(?:$|[[(]|\.(?:mkv|mp4|avi|webm)$))/iu;

function namedEdition(filename) {
  const { base } = archivePart(filename);
  const stem = stripFansubPrefix(base).replace(/^(?:\[[^\[\]]+\][ ._-]*)+/u, '')
    .replace(/\.(?:mkv|mp4|avi|webm|m4v|mov|ts)$/iu, '');
  const match = editionMarker.exec(stem);
  if (!match || !/\p{L}/u.test(match[1])) return undefined;
  const marker = match[2].toLowerCase();
  const type = /^(?:ov|oa|on)/u.test(marker) ? 'ova' : /^(?:sp|es)/u.test(marker) ? 'special' : 'film';
  const title = match[1].replace(/[_.]+/gu, ' ').trim();
  const subtitle = /^\s*[:–—-]\s*(.+?)(?=\s*[[()]|$)/u.exec(stem.slice(match[0].length))?.[1]?.trim();
  return { type, title: type === 'film' ? title.replace(/\s+the$/iu, '') : title,
    number: match[3] === undefined ? undefined : Number(match[3]), subtitle };
}

function releaseMetadata(files) {
  const documents = files.filter(file => file.kind === 'video' || file.kind === 'archive');
  const { groups } = groupTopicDocuments(documents.map(file => ({
    id: file.id, kind: 'document', filename: file.name, caption: file.caption,
  })), undefined, { unordered: true });
  const parsed = new Map(groups.flatMap(group => group.posts.map(post => [post.id, { group, post }])));
  return new Map(documents.map(file => {
    const { group, post } = parsed.get(file.id) ?? {};
    const edition = namedEdition(file.name);
    const extra = releaseExtra(stripFansubPrefix(archivePart(file.name).base));
    const filmSeries = group?.film && forumFilmSeries(group.title);
    const standalone = group && post?.season === undefined && post?.episode === undefined && standaloneYear.test(archivePart(file.name).base);
    const entryType = extra ? (extra.type === 'OVA' ? 'ova' : 'special') : group?.edition === 'OVA' ? 'ova' : group?.film ? 'film' :
      edition?.type ?? (post?.episode !== undefined ? 'episode' : standalone ? 'film' : undefined);
    const title = group?.referenceSeries || filmSeries || extra?.work || edition?.title || group?.title;
    const episode = entryType === 'episode' ? post?.episode : entryType === 'ova' || entryType === 'special' ?
      extra?.number ?? edition?.number ?? post?.episode : undefined;
    const filmTitle = filmSeries ? group.title : edition?.subtitle ??
      (edition?.number !== undefined ? 'Filme ' + edition.number : undefined);
    return [file.id, { title, entryType, season: entryType === 'episode' || extra ? post?.season ?? extra?.season : undefined, episode,
      edition: extra?.season !== undefined ? extra.title : group?.edition === 'OVA' ? group.referenceTitle :
        entryType === 'film' ? filmTitle : undefined,
      part: post?.part ?? archivePart(file.name).part, fansub: group?.release ?? releaseFansub(file.name) }];
  }));
}

export function cloudCatalog(config, { Api, invoke, privateChat, now = () => Math.floor(Date.now() / 1000) }) {
  const scopes = new Map([
    ['archive', config.forum],
    ['backup', config.backupForum],
    ['hosting', config.cloud?.readOnly ? undefined : config.cloud],
  ].filter(([, scope]) => scope));
  const cached = new Map();
  const indexed = new Map();

  function link(key, id) {
    return 'https://t.me/c/' + scopes.get(key).channelId + '/' + id;
  }

  async function resolve(key) {
    const scope = scopes.get(key);
    if (!scope) return { status: 'unavailable' };
    const channel = await privateChat(scope);
    if (!channel?.megagroup || !channel.forum || channel.broadcast) return { status: 'unavailable' };
    if (channel.noforwards) return { status: 'blocked' };
    return { channel, reader: cloudSession({ Api, invoke, channel, catalogKey: config.key, includeRequests: key === 'archive' }) };
  }

  // Account FloodWait and session errors reach the shared connector gate. A denied
  // source does not discard a successful read of another authorized source.
  async function readSource(key, operation) {
    try {
      const peer = await resolve(key);
      return peer.reader ? await operation(peer) : peer;
    } catch (error) {
      const code = error?.errorMessage ?? '';
      if (/^(?:FLOOD|SLOWMODE_WAIT|SESSION_|AUTH_KEY_)/.test(code)) throw error;
      return { status: 'unavailable' };
    }
  }

  async function listTopics(key, { channel, reader }, refresh = false) {
    const known = cached.get(key);
    const checkedAt = now();
    if (!refresh && known?.channel === channel && checkedAt - known.checkedAt < metadataTtl) return known;
    const page = await reader.scanTopics(catalogTopicLimit, 3);
    const topics = singleLetter(page.topics.map(topic => ({ ...topic, title: cloudName(topic.title, 128) || 'Tópico ' + topic.id,
      role: topicRole(key, topic), link: link(key, topic.id) })));
    const snapshot = { channel, checkedAt, topics, status: page.partial ? 'partial' : 'ready' };
    cached.set(key, snapshot);
    return snapshot;
  }

  async function indexTopic({ channel, reader }, folder, fresh) {
    const known = indexed.get(folder);
    const checkedAt = now();
    if (!fresh && known?.channelId === String(channel.id) && checkedAt - known.checkedAt < seriesTtl) return known;
    const messages = [];
    let before = 0;
    for (let page = 0; page < seriesPages && before !== null; page++) {
      const result = await reader.history({ folder, before });
      messages.push(...result.messages);
      before = result.next;
    }
    const snapshot = { channelId: String(channel.id), checkedAt, series: buildSeries(messages), status: before === null ? 'ready' : 'partial' };
    indexed.set(folder, snapshot);
    return snapshot;
  }

  return {
    // The series of one organized topic, or one of those series with its files.
    async series({ folder, id, after = 0, fresh }) {
      const result = await readSource('archive', async peer => {
        const { topics } = await listTopics('archive', peer);
        const topic = topics.find(item => item.id === folder && item.role === 'organized');
        if (!topic || !await peer.reader.topicById(folder)) return { status: 'unavailable' };
        const index = await indexTopic(peer, folder, fresh);
        const view = { status: index.status, topic: topic.title };
        const summary = item => ({ ...seriesSummary(item), link: link('archive', item.id) });
        if (!id) return { ...view, series: index.series.map(summary) };
        const item = index.series.find(entry => entry.id === id);
        if (!item) return { ...view, status: 'unavailable' };
        const files = item.files.slice(after, after + cloudSeriesPage).map(file => ({ ...file, link: link('archive', file.id) }));
        // What a client needs to add the MyAnimeList sheet to this cover, when it has none.
        const target = item.cover && !item.sheet.malId ?
          { channelId: String(scopes.get('archive').channelId), caption: item.caption } : undefined;
        return { ...view, series: [{ ...summary(item), synopsis: item.sheet.synopsis }], files, ...(target && { target }),
          next: after + files.length < item.files.length ? after + files.length : null };
      });
      return { state: 'cloud_series', folder, checkedAt: now(), series: [], files: [], next: null, ...result };
    },
    async inventory({ role } = {}) {
      const sources = [];
      for (const key of role === 'organized' ? ['archive'] : scopes.keys()) {
        const { topics = [], status } = await readSource(key, peer => listTopics(key, peer, true));
        sources.push({ key, topics: role ? topics.filter(topic => topic.role === role) : topics, status });
      }
      return { state: 'cloud_catalog', checkedAt: now(), sources };
    },
    async entries({ source, role, folder, before, q }) {
      const result = await readSource(source, async peer => {
        const { reader } = peer;
        const { topics, status } = await listTopics(source, peer);
        const byId = new Map(topics.map(topic => [topic.id, topic]));
        // Scope a folder to a currently visible topic on the verified peer.
        if (folder && ((role && byId.get(folder)?.role !== role) || !await reader.topicById(folder))) {
          return { status: 'unavailable' };
        }
        const page = await reader.files({ folder, before, q });
        if (page.state !== 'cloud_files') return { status: 'unavailable' };
        const partial = status === 'partial' || page.partial || Boolean(q) || page.files.some(file => !byId.has(file.folder));
        const visible = page.files.filter(file => byId.has(file.folder) && (!role || byId.get(file.folder).role === role));
        const series = releaseMetadata(visible);
        const files = visible.map(file => {
          const topic = byId.get(file.folder);
          return { ...file, ...series.get(file.id), link: link(source, file.id), role: topic.role, topic: topic.title };
        });
        return { status: partial ? 'partial' : 'ready', next: page.next, files };
      });
      return { state: 'cloud_entries', source, checkedAt: now(), next: null, files: [], ...result };
    },
  };
}
