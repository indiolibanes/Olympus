import { buildCatalog, duplicateCandidates, editionTypes, findSeries, letterFor } from './catalog.mjs';
import { forumEnrichmentSnapshot } from './forum-panel.mjs';
import { animeFormats, animeProviders } from './anime-lookup.mjs';
import { catalogMetadataLink } from './catalog-import.mjs';
import { forumCatalogSnapshot } from './live-catalog.mjs';
import { catalogEpisodeReports, populateEpisodeAudit } from './episode-audit-view.mjs';

const library = document.querySelector('[data-rhea-telegram-library]');

const get = id => document.getElementById(id);
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
const count = new Intl.NumberFormat('pt-BR');
const kindLabels = { episode: 'Episódio', ova: 'OVA', ona: 'ONA', special: 'Especial', movie: 'Filme', extra: 'Extra' };
let snapshot;
let catalog;
let messages;
let selected = '';

const alphabet = [...document.querySelectorAll('[data-letter]')];

function selectCorrection(id) {
  if (!snapshot.correctionIds.includes(id)) return;
  get('correction-id').value = String(id);
  populateCorrection();
  const row = messages.get(id);
  get('correction-file').textContent = row.filename || 'Post #' + id;
  get('correction-file').hidden = get('correction-choose-post').hidden = false;
  get('correction-post-select').hidden = true;
  get('correction-feedback').textContent = '';
  get('correcoes').scrollIntoView({ block: 'start' });
  get('correction-series').focus({ preventScroll: true });
}

function correctionButton(id) {
  const button = element('button', 'Editar no catálogo');
  button.type = 'button';
  button.className = 'editorial-action catalog-correction';
  button.setAttribute('aria-label', 'Editar no catálogo · Post #' + id);
  button.addEventListener('click', () => selectCorrection(id));
  return button;
}

const airingLabels = { finished_airing: 'Exibição encerrada', currently_airing: 'Em exibição', not_yet_aired: 'Ainda não estreou' };
const sourceLabels = { manga: 'Mangá', light_novel: 'Light novel', web_manga: 'Mangá digital', novel: 'Romance',
  original: 'Original', visual_novel: 'Visual novel', game: 'Jogo', book: 'Livro' };

function metadataView({ season, edition, candidate }) {
  const href = catalogMetadataLink(candidate);
  if (!href) return null;
  const paragraphs = [];
  const summary = [edition || (season && 'Temporada ' + season), animeFormats[candidate.format], candidate.year,
    candidate.episodes && candidate.episodes + ' episódios', candidate.duration && candidate.duration + ' min por episódio',
    candidate.score && 'Nota ' + candidate.score + '/10'].filter(Boolean);
  if (summary.length) paragraphs.push(summary.join(' · '));
  if (candidate.studios?.length) paragraphs.push('Estúdios · ' + candidate.studios.join(', '));
  if (candidate.genres?.length) paragraphs.push('Gêneros · ' + candidate.genres.join(', '));
  const dates = [candidate.startDate, candidate.endDate].filter(Boolean).join(' a ');
  const details = [dates, airingLabels[candidate.status],
    candidate.source && 'Origem · ' + (sourceLabels[candidate.source] ?? candidate.source.replaceAll('_', ' ')),
    candidate.rating && 'Classificação MAL · ' + candidate.rating.toUpperCase().replaceAll('_', '-')].filter(Boolean);
  if (details.length) paragraphs.push(details.join(' · '));
  const cover = /^https:\/\/(?:cdn\.myanimelist\.net\/images\/anime\/|s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/large\/)[\w/.-]+\.(?:png|jpe?g|webp)$/i
    .test(candidate.cover ?? '') ? candidate.cover : undefined;
  return { href, paragraphs, synopsis: candidate.synopsis, cover,
    linkText: 'Ver ficha no ' + animeProviders[candidate.provider ?? 'anilist'] };
}

function catalogCard(entry) {
  const rows = entry.units.flatMap(unit => unit.items);
  const seasons = new Map();
  for (const row of rows) {
    const heading = row.season == null ? 'Sem temporada definida' : 'Temporada ' + row.season;
    if (!seasons.has(heading)) seasons.set(heading, []);
    seasons.get(heading).push({
      id: row.id, anchor: 'post-' + row.id, title: row.label || episodeLabel(row),
      lines: ['Post #' + row.id + (row.albumId ? ' · Álbum' : ''), 'Legenda · ' + (row.caption || '—'),
        'Arquivo · ' + (row.referenceName || row.filename || '—')],
      attachment: row.referenceName ? 'Nome do anexo no Telegram · ' + row.filename : undefined,
      link: row.link, correctable: Boolean(row.filename),
    });
  }
  const coverage = snapshot.complete ? catalogEpisodeReports(entry, rows).map(report => ({
    heading: 'Cobertura · Temporada ' + report.season,
    populate: section => populateEpisodeAudit(section, report, { complete: true, endpoint: library.dataset.animeMetadataEndpoint }),
  })) : [];
  return { key: 'series:' + entry.id, title: entry.title, count: count.format(rows.length) + ' posts',
    aliases: entry.aliases?.map(alias => alias.title).join(' · '),
    metadata: (entry.metadata ?? []).map(metadataView), coverage,
    folders: Array.from(seasons, ([heading, posts]) => ({ heading, posts })) };
}

function metadataCard(model) {
  const card = element('div');
  if (!model) return card;
  card.append(...model.paragraphs.map(text => element('p', text)));
  if (model.synopsis) {
    const synopsis = element('details');
    synopsis.append(element('summary', 'Sinopse'), element('p', model.synopsis));
    card.append(synopsis);
  }
  const link = element('a', model.linkText);
  Object.assign(link, { href: model.href, target: '_blank', rel: 'noopener noreferrer' });
  card.append(link);
  if (model.cover) {
    const cover = element('a', 'Abrir capa');
    Object.assign(cover, { href: model.cover, target: '_blank', rel: 'noopener noreferrer' });
    card.append(' · ', cover);
  }
  return card;
}

function renderPlainCatalog(cards) {
  get('catalog-items').replaceChildren(...cards.map(card => {
    const details = element('details');
    const summary = element('summary');
    if (card.count) summary.append(element('strong', card.title), element('span', card.count));
    else summary.textContent = card.title;
    details.append(summary);
    if (card.aliases) details.append(element('p', card.aliases));
    details.append(...card.metadata.map(metadataCard));
    for (const { heading, populate } of card.coverage) {
      const section = element('section');
      populate(section);
      details.append(element('h3', heading), section);
    }
    for (const { heading, posts } of card.folders) {
      if (heading) details.append(element('h3', heading));
      const list = element('ul');
      list.append(...posts.map(post => {
        const item = element('li');
        if (post.anchor) item.id = post.anchor;
        if (post.title) item.append(element('strong', post.title));
        item.append(...post.lines.map(line => element('span', line)));
        if (post.attachment) item.append(element('small', post.attachment));
        if (post.link) {
          const link = element('a', 'Abrir no Telegram');
          Object.assign(link, { href: post.link, rel: 'noreferrer' });
          item.append(link);
        }
        if (post.correctable) item.append(correctionButton(post.id));
        return item;
      }));
      details.append(list);
    }
    return details;
  }));
}

let showCatalog = renderPlainCatalog;

export function installCatalogPreview(mount) {
  showCatalog = mount(get('catalog-items'), renderPlainCatalog, selectCorrection);
  renderCatalog();
}

function renderCatalog() {
  const entries = findSeries(catalog, get('library-query').value)
    .filter(entry => !selected || letterFor(entry.key) === selected);
  const cards = entries.map(catalogCard);
  if (!selected && !get('library-query').value.trim() && catalog.unresolved.length) {
    const posts = catalog.unresolved.flatMap(group => group.items).map(row => ({
      id: row.id, lines: ['Post #' + row.id + ' · ' + (row.filename || row.caption || '—')],
      link: row.link, correctable: Boolean(row.filename),
    }));
    cards.push({ key: 'unresolved', title: 'Posts sem série confirmada', metadata: [], coverage: [], folders: [{ posts }] });
  }
  showCatalog(cards);
  get('catalog-result').textContent = entries.length ? count.format(entries.length) + ' séries exibidas' :
    snapshot.sourceId === 'empty' ? 'Carregue um tópico para começar.' : 'Nenhuma série corresponde à busca.';
  if (catalog.unresolved.length) get('catalog-result').textContent += ' · ' + catalog.unresolved.flatMap(group => group.items).length + ' posts sem série confirmada.';
  for (const button of alphabet) {
    button.setAttribute('aria-pressed', String(button.dataset.letter === selected));
    button.disabled = !!button.dataset.letter && !catalog.entries.some(entry => letterFor(entry.key) === button.dataset.letter);
  }
}

function episodeLabel(row) {
  const kind = kindLabels[row.kind];
  if (row.episode == null && row.kind === 'episode') return 'Episódio sem número';
  return kind + (row.episode == null ? '' : ' ' + row.episode) + (row.part == null ? '' : ' · Parte ' + row.part);
}

function renderPlainDuplicateRows(rows) {
  get('duplicate-items').replaceChildren(...rows.map(row => element('li', row.text)));
}

let showDuplicateRows = renderPlainDuplicateRows;

export function installDuplicatePreview(mount) {
  showDuplicateRows = mount(get('duplicate-items'), renderPlainDuplicateRows);
  renderDuplicates();
}

function renderDuplicates() {
  const clusters = new Map();
  const labels = { exact_metadata: 'Metadados iguais', telegram_media_identity: 'Mesma referência de mídia', verified_sha256: 'SHA-256 igual' };
  for (const { basis, ids } of duplicateCandidates(catalog)) {
    const key = ids.join(',');
    if (!clusters.has(key)) clusters.set(key, { ids, labels: [] });
    clusters.get(key).labels.push(labels[basis]);
  }
  get('duplicate-count').textContent = count.format(clusters.size);
  showDuplicateRows(Array.from(clusters, ([key, cluster]) => ({
    key,
    text: cluster.ids.map(id => '#' + id).join(' e ') + ' · ' + cluster.labels.join(' · '),
  })));
}

function populateCorrection() {
  const row = messages.get(Number(get('correction-id').value));
  for (const name of ['season', 'episode', 'part', 'kind', 'label']) get('correction-' + name).value = row?.[name] ?? '';
  get('correction-series').value = row?.seriesId ?? '';
  get('correction-details').open = false;
  get('correction-reset').disabled = !row || !Object.hasOwn(snapshot.overrides, row.id);
}

function refresh() {
  catalog = buildCatalog(snapshot);
  messages = new Map(catalog.chronological.map(row => [row.id, row]));
  get('series-count').textContent = count.format(catalog.entries.length);
  renderCatalog();
  renderDuplicates();
  populateCorrection();
}

function chooseLetter(letter) {
  selected = letter;
  renderCatalog();
}

function correctionKey(channelId, id) {
  return 'rhea:telegram:catalog:v1:' + channelId + ':' + id;
}

function loadCorrections({ channelId, series, correctionIds }) {
  const overrides = {};
  if (!channelId) return overrides;
  const byTitle = new Map(series.map(item => [item.title, item.id]));
  for (const id of correctionIds) {
    try {
      const saved = JSON.parse(localStorage.getItem(correctionKey(channelId, id)));
      if (!editionTypes.includes(saved?.kind) ||
          (saved.seriesTitle !== null && (typeof saved.seriesTitle !== 'string' || !saved.seriesTitle.trim() ||
            saved.seriesTitle.length > 160))) continue;
      if (saved.seriesTitle !== null && !byTitle.has(saved.seriesTitle)) {
        const seriesId = 'saved-series-' + id;
        series.push({ id: seriesId, title: saved.seriesTitle });
        byTitle.set(saved.seriesTitle, seriesId);
      }
      const patch = { seriesId: byTitle.get(saved.seriesTitle) ?? null, kind: saved.kind };
      if (typeof saved.label === 'string' && saved.label.length <= 160) patch.label = saved.label;
      for (const name of ['season', 'episode', 'part']) {
        const value = saved[name];
        if (value === null || (Number.isFinite(value) && value >= (name === 'part' ? 1 : 0) &&
            value <= 99999 && (name === 'episode' || Number.isInteger(value)))) patch[name] = value;
      }
      overrides[id] = patch;
    } catch { /* A missing or unreadable browser record leaves the original metadata visible. */ }
  }
  return overrides;
}

function showPostPicker() {
  get('correction-file').hidden = get('correction-choose-post').hidden = true;
  get('correction-post-select').hidden = false;
}

export function setCatalogSnapshot(current = { sourceId: 'empty', series: [], messages: [], correctionIds: [] }) {
  snapshot = { ...current, series: [...current.series] };
  snapshot.overrides = loadCorrections(snapshot);
  showPostPicker();
  get('correction-feedback').textContent = '';
  if (selected && !snapshot.series.some(entry => letterFor(entry.title) === selected)) selected = '';
  get('demo-title').textContent = snapshot.sourceId === 'forum-topic' ? 'Catálogo · ' + snapshot.title :
    snapshot.sourceId === 'empty' ? 'Catálogo do Telegram' : 'Canal de teste autorizado';
  get('inventory-source').textContent = snapshot.sourceId === 'empty' ? 'Carregue um tópico para ver as obras do seu acervo.' :
    snapshot.complete ? 'Histórico consultado no Telegram.' :
      'Inventário parcial do Telegram. O catálogo mostra os posts lidos.';
  const byId = new Map(snapshot.messages.map(post => [post.id, post]));
  get('correction-id').replaceChildren(...snapshot.correctionIds.map(id => {
    const file = byId.get(id)?.filename;
    return new Option('Post #' + id + (file ? ' · ' + file : ''), String(id));
  }));
  get('correction-series').replaceChildren(new Option('Sem série definida', ''),
    ...snapshot.series.map(item => new Option(item.title, item.id)));
  get('correction-form').querySelector('[type="submit"]').disabled = !snapshot.correctionIds.length;
  get('message-count').textContent = count.format(snapshot.messages.length);
  refresh();
}
for (const kind of editionTypes) get('correction-kind').append(new Option(kindLabels[kind], kind));
for (const button of alphabet) button.addEventListener('click', () => chooseLetter(button.dataset.letter));
get('library-query').addEventListener('input', renderCatalog);
get('correction-id').addEventListener('change', populateCorrection);
get('correction-choose-post').addEventListener('click', () => {
  showPostPicker();
  get('correction-id').focus();
});
library.addEventListener('rhea:catalog-edit', event => selectCorrection(event.detail));
get('correction-form').addEventListener('submit', event => {
  event.preventDefault();
  const id = get('correction-id').value;
  if (!snapshot.channelId || !messages.has(Number(id))) return;
  const advanced = get('correction-details').open;
  const patch = {
    ...snapshot.overrides[id],
    seriesId: get('correction-series').value || null, kind: get('correction-kind').value,
    ...(advanced && {
      label: get('correction-label').value.trim(),
      ...Object.fromEntries(['season', 'episode', 'part'].map(name => {
        const field = get('correction-' + name);
        return [name, field.value === '' ? null : field.valueAsNumber];
      })),
    }),
  };
  const series = snapshot.series.find(item => item.id === patch.seriesId);
  const { seriesId, ...saved } = patch;
  try {
    localStorage.setItem(correctionKey(snapshot.channelId, id), JSON.stringify({ ...saved, seriesTitle: series?.title ?? null }));
  } catch {
    get('correction-feedback').textContent = 'Não foi possível salvar. Verifique se o navegador permite guardar dados deste site.';
    return;
  }
  snapshot.overrides[id] = patch;
  refresh();
  const row = messages.get(Number(id));
  get('correction-feedback').textContent = series ? 'Salvo neste navegador. ' + series.title + ' · ' + kindLabels[row.kind] + '.' :
    'Salvo neste navegador. ' + kindLabels[row.kind] + ' sem série vinculada.';
});
get('correction-reset').addEventListener('click', () => {
  const id = get('correction-id').value;
  try {
    localStorage.removeItem(correctionKey(snapshot.channelId, id));
  } catch {
    get('correction-feedback').textContent = 'O navegador não permitiu remover a correção.';
    return;
  }
  delete snapshot.overrides[id];
  refresh();
  get('correction-feedback').textContent = 'Correção removida do catálogo.';
});
selected = /^[A-Z]$/.test(location.hash.slice(1)) ? location.hash.slice(1) : '';
function refreshForumCatalog() {
  const forum = forumEnrichmentSnapshot();
  if (forum?.channelId) setCatalogSnapshot(forumCatalogSnapshot(forum));
  else if (snapshot?.sourceId === 'forum-topic') setCatalogSnapshot();
}
library.addEventListener('rhea:forum-inventory-change', refreshForumCatalog);
library.addEventListener('rhea:catalog-metadata-change', refreshForumCatalog);
setCatalogSnapshot();
