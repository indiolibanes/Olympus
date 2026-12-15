import { comparePixivIds, pixivCollection } from '../pixiv.mjs';
import { visibleContent } from './content.mjs';
import { maxFollowRecent, maxFollowSources, maxZipItems } from './limits.mjs';

const interval = 15 * 60_000;
const maxFollowPages = 40;
const danbooru = new Set(['https://danbooru.donmai.us', 'https://safebooru.donmai.us']);
const historyKeys = rows => rows.flatMap(row => row.items.map(item => item.historyKey));
const cursored = n => Number.isSafeInteger(n) && n >= 0;
const newestFirst = (a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0) || comparePixivIds(String(b.postId), String(a.postId));
const pixivCursor = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,19})$/.test(value);
const cursorFor = (value, platform) => platform === 'pixiv' ? pixivCursor(value) : cursored(value);
const pixivUnavailable = error => ['pixiv_access_refused', 'pixiv_provider_unavailable'].includes(error.code);


function publicationPage(item, platform) {
  if (platform !== 'pixiv') return allowedUrl(item.page, /^\/posts\/\d+$/);
  return pixivCursor(item.postId) && item.postId !== '0' && item.page === 'https://www.pixiv.net/artworks/' + item.postId;
}

function allowedUrl(value, path) {
  try {
    const url = new URL(value);
    return danbooru.has(url.origin) && !url.username && !url.password && path.test(url.pathname);
  } catch { return false; }
}

function followingUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  const pixiv = pixivCollection(url);
  if (pixiv) return { platform: 'pixiv', url: pixiv.url };
  if (!allowedUrl(value, /^\/(?:posts\/?|(?:artists|users)\/\d+\/?)?$/)) return null;
  const profile = /^\/(artists|users)\/(\d+)/.exec(url.pathname);
  if (profile) return { platform: 'danbooru', url: url.origin + '/' + profile[1] + '/' + profile[2] };
  const tag = url.searchParams.get('tags')?.trim();
  return /^(?:user:)?[\p{L}\p{N}_.()'-]{1,120}$/u.test(tag ?? '')
    ? { platform: 'danbooru', url: url.origin + '/posts?' + new URLSearchParams({ tags: tag }) } : null;
}

function followRow(source, items = []) {
  return { ...source, after: source.latestId, items, followedAt: Math.floor(Date.now() / 1000) * 1000 };
}

function recentItems(items, row, batch, initial = false) {
  const platform = row.platform ?? 'danbooru';
  return items.filter(item => cursorFor(item.postId, platform) &&
    comparePixivIds(String(item.postId), String(row.after)) > 0 &&
    (initial || item.postedAt >= row.followedAt || (platform === 'pixiv' && item.postedAt == null)) &&
    typeof item.historyKey === 'string' && publicationPage(item, platform)).map(item => ({
    postId: item.postId, postedAt: item.postedAt, historyKey: item.historyKey, page: item.page, platform,
    batch, ...(initial && { initial: true }),
    title: item.title || 'Publicação #' + item.postId, adult: item.adult, rating: item.rating, ai: item.ai,
    preview: /^https:\/\/cdn\.donmai\.us\//.test(item.preview ?? '') ? item.preview : null,
  }));
}

function validSource(source, platform) {
  if (!source || typeof source.tag !== 'string' || !cursorFor(source.latestId, platform)) return false;
  if (platform !== 'pixiv') return allowedUrl(source.url, /^\/posts$/);
  const target = followingUrl(source.url);
  return target?.platform === 'pixiv' && target.url === source.url;
}

export function mountFollowing({ storage, api, pause, readHistory, getFilters, isBusy, open, exportBatch }) {
  const get = id => document.getElementById('iris-' + id);
  const follow = get('follow'), title = get('following-title'), update = get('following-update');
  const status = get('following-status'), list = get('following-tags'), grid = get('following-grid');
  const seen = get('following-seen'), empty = get('following-empty');
  const photos = get('following-photos'), photosTitle = get('following-photos-title');
  const manage = get('following-manage'), save = get('following-export'), cancel = get('following-cancel');
  const rights = get('following-rights'), rightsLabel = get('following-rights-label');
  const field = get('url'), bundleToggle = get('bundle-toggle'), bundlePanel = get('bundle-panel');
  const bundle = get('following-bundle'), links = get('following-links'), sendRecent = get('following-send-recent');
  const add = get('following-add'), bundleStatus = get('following-bundle-status'), bundleErrors = get('following-bundle-errors');
  const key = storage + '-iris-following-v1';
  let current = null, job = null, lastCheck = 0, downloaded = new Set();
  let rows = [];

  function readRows() {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(value)) rows = value.filter(row => row && typeof row.tag === 'string' &&
        validSource({ ...row, latestId: row.after }, row.platform ?? 'danbooru') && cursored(row.followedAt) &&
        Array.isArray(row.items)).slice(0, maxFollowSources);
    } catch { status.textContent = 'Não foi possível abrir as fontes salvas neste navegador.'; }
    return rows;
  }

  function writeRows(value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch {
      status.textContent = 'Não foi possível salvar o acompanhamento neste navegador.';
      return false;
    }
    rows = value;
    render();
    return true;
  }

  const action = (label, click, name = label) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'editorial-action';
    button.textContent = label;
    button.setAttribute('aria-label', name);
    button.addEventListener('click', click);
    return button;
  };

  function visibleItems() {
    const items = new Map();
    const filters = getFilters();
    const newestBatch = Math.max(0, ...rows.map(row => cursored(row.lastBatch) ? row.lastBatch : 0));
    for (const row of rows) {
      for (const item of row.items) {
        if (item && (item.initial || !newestBatch || item.batch === newestBatch) && !downloaded.has(item.historyKey) && !items.has(item.historyKey) &&
            visibleContent(item, filters) && publicationPage(item, row.platform ?? 'danbooru')) {
          items.set(item.historyKey, { ...item, tag: row.tag });
        }
      }
    }
    return [...items.values()].sort(newestFirst);
  }

  function syncControls(items = visibleItems()) {
    const { running, resumable } = exportBatch.state();
    follow.hidden = !current;
    const followed = rows.some(row => row.url === current?.url);
    follow.textContent = followed ? 'Tag acompanhada' : 'Acompanhar esta tag';
    follow.disabled = Boolean(job) || isBusy() || followed;
    add.disabled = Boolean(job) || isBusy() || !links.value.trim();
    add.textContent = sendRecent.checked ? 'Acompanhar e enviar ao Drive' : 'Acompanhar links';
    links.readOnly = Boolean(job);
    sendRecent.disabled = Boolean(job) || isBusy();
    update.disabled = Boolean(job) || isBusy() || !rows.length;
    seen.disabled = Boolean(job) || isBusy() || !items.length;
    save.hidden = !items.length && !resumable;
    rightsLabel.hidden = save.hidden || resumable;
    rights.disabled = isBusy() || Boolean(job);
    save.disabled = isBusy() || Boolean(job) || (!resumable && !rights.checked);
    save.textContent = resumable ? 'Retomar envio das novidades' : 'Baixar todas no Drive';
    cancel.hidden = !running;
  }

  function render() {
    const items = visibleItems();
    title.textContent = 'Novas ilustrações' + (items.length ? ' (' + items.length + ')' : '');
    syncControls(items);
    photos.hidden = !items.length;
    if (!items.length) photos.open = false;
    photosTitle.textContent = 'Miniaturas das novidades (' + Math.min(items.length, maxZipItems) + ')';
    empty.hidden = rows.length > 0;
    manage.hidden = !rows.length;
    list.replaceChildren(...rows.map(row => {
      const li = document.createElement('li');
      const identity = document.createElement('div');
      identity.className = 'iris-follow-identity';
      const initials = document.createElement('span');
      initials.className = 'iris-follow-initials';
      initials.setAttribute('aria-hidden', 'true');
      const name = row.tag.replace(/^user:/, '');
      const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
      initials.textContent = (words.length > 1 ? words.slice(0, 2).map(word => [...word][0]).join('')
        : [...(words[0] ?? name)].slice(0, 2).join('')).toLocaleUpperCase('pt-BR');
      const tag = document.createElement('strong');
      tag.textContent = row.tag;
      identity.append(initials, tag);
      const controls = document.createElement('div');
      controls.className = 'iris-follow-card-actions';
      const openLabel = row.platform === 'pixiv' && row.url.includes('/users/') ? 'Abrir perfil' : 'Abrir busca';
      controls.append(action(openLabel, () => open(row.url), openLabel + ' de ' + row.tag),
        action('Deixar de acompanhar', () => {
          if (!writeRows(readRows().filter(saved => saved.url !== row.url))) return;
          status.textContent = 'Você deixou de acompanhar ' + row.tag + '.';
          const nextAction = list.querySelector('button:not([disabled])');
          (nextAction ?? title).focus();
        }, 'Deixar de acompanhar ' + row.tag));
      li.append(identity, controls);
      return li;
    }));
    grid.replaceChildren(...items.slice(0, maxZipItems).map(item => {
      const li = document.createElement('li');
      if (/^https:\/\/cdn\.donmai\.us\//.test(item.preview ?? '')) {
        const image = document.createElement('img');
        image.src = item.preview;
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.alt = '';
        li.append(image);
      }
      const description = document.createElement('span');
      description.textContent = item.title + ' · ' + item.tag;
      li.append(description, action('Abrir na Íris', () => open(item.page), 'Abrir publicação #' + item.postId + ' na Íris'));
      return li;
    }));
  }

  async function syncHistory() {
    try {
      const history = await readHistory([...new Set(historyKeys(rows))]);
      downloaded = new Set([...history].filter(([, item]) => item.downloadAt).map(([id]) => id));
    } catch { /* The feed remains available when download history cannot be read. */ }
    render();
  }

  async function readFollow({ url, platform }, parameters, collect, signal) {
    let before;
    let source;
    const items = new Map();
    const seen = new Set();
    const followOnly = !collect;
    for (let slice = 0; ; slice++) {
      const response = await api({ mode: 'scan', url: source?.url ?? url, followPreview: true, ...parameters,
        ...(followOnly && { followOnly }), ...(before && { before }) }, signal);
      const data = await response.json();
      if (!validSource(data.follow, platform) || !Array.isArray(data.items) ||
          (platform === 'pixiv' && (data.platform !== platform || data.follow.url !== url)) ||
          (platform === 'danbooru' &&
            (data.platform !== platform || followingUrl(data.follow.url)?.url !== data.follow.url)) ||
          (source && data.follow.url !== source.url)) throw new Error('A fonte não retornou um acompanhamento válido.');
      source ??= { ...data.follow, platform };
      for (const item of data.items) {
        if (typeof item.historyKey === 'string' && !items.has(item.historyKey)) items.set(item.historyKey, item);
        if (items.size === maxFollowRecent) break;
      }
      if (!collect || !data.next || items.size === maxFollowRecent) break;
      if (seen.has(data.next) || slice + 1 >= maxFollowPages) {
        const provider = platform === 'pixiv' ? 'Pixiv' : 'Danbooru';
        throw new Error(`A consulta ao ${provider} ficou incompleta. Tente novamente.`);
      }
      before = data.next;
      seen.add(before);
      await pause(1000, signal);
    }
    return { source, items: [...items.values()] };
  }

  async function refresh(manual = false) {
    readRows();
    if (!rows.length || job || isBusy() || (!manual && (document.hidden || Date.now() - lastCheck < interval))) return;
    if (manual) photos.open = false;
    const { signal } = job = new AbortController();
    const batch = lastCheck = Date.now();
    status.textContent = 'Consultando as fontes acompanhadas…';
    render();
    let pixivRefused = false;
    let failed = false;
    try {
      for (const [index, row] of [...rows].entries()) {
        if (index) await pause(1000, signal);
        if (isBusy() || document.hidden) { failed = true; break; }
        const platform = row.platform ?? 'danbooru';
        if (pixivRefused && platform === 'pixiv') continue;
        try {
          const { source, items } = await readFollow({ url: row.url, platform }, {
            after: row.after, hideAdult: false, hideAi: false,
          }, true, signal);
          const after = source.latestId;
          if (source.url !== row.url || comparePixivIds(String(after), String(row.after)) <= 0) continue;
          const saved = readRows();
          const latest = saved.find(entry => entry.url === row.url);
          if (!latest || latest.after !== row.after || latest.followedAt !== row.followedAt) continue;
          const fresh = recentItems(items, row, batch);
          if (!writeRows(saved.map(entry => entry === latest ? { ...entry, after,
            ...(fresh.length && { lastBatch: batch }),
            items: [...fresh, ...entry.items].sort(newestFirst).slice(0, maxFollowRecent),
          } : entry))) { failed = true; break; }
        } catch (error) {
          signal.throwIfAborted();
          failed = true;
          if (pixivUnavailable(error)) pixivRefused = true;
          else if ([401, 403, 429].includes(error.status)) break;
        }
      }
      await syncHistory();
      const items = visibleItems();
      const found = items.filter(item => item.batch === batch).length;
      status.textContent = pixivRefused ? 'A consulta ao Pixiv ficou pendente. As novidades das outras fontes foram mantidas.'
        : failed ? 'A consulta ficou incompleta. Tente atualizar novamente.'
          : found ? found + (found === 1 ? ' nova ilustração encontrada.' : ' novas ilustrações encontradas.')
            : items.length ? 'Nenhuma novidade nesta consulta. Há ilustrações aguardando envio.'
              : 'Nenhuma ilustração nova com os filtros atuais.';
    } catch (error) {
      if (!signal.aborted) status.textContent = 'A consulta foi interrompida.';
    } finally {
      job = null;
      render();
    }
  }

  bundle.addEventListener('submit', async event => {
    event.preventDefault();
    if (job || isBusy()) return;
    const lines = links.value.split(/\r?\n/).flatMap((line, index) => {
      const value = line.trim();
      return value ? [{ value, line: index + 1, target: followingUrl(value) }] : [];
    });
    if (!lines.length) return;
    bundleErrors.replaceChildren();
    bundleErrors.hidden = true;
    if (lines.length > maxFollowSources) {
      bundleStatus.textContent = `Cole até ${maxFollowSources} links por vez.`;
      return;
    }

    const send = sendRecent.checked;
    const { signal } = job = new AbortController();
    const added = new Set(), visited = new Set();
    let pixivRefused = false;
    const unresolved = [];
    let duplicates = 0, queries = 0, stopped = '';
    function unresolvedLine(entry, message) {
      unresolved.push(entry.value);
      const li = document.createElement('li');
      li.textContent = 'Linha ' + entry.line + '. ' + message;
      bundleErrors.append(li);
    }

    render();
    try {
      for (const [index, entry] of lines.entries()) {
        signal.throwIfAborted();
        const target = entry.target;
        if (!target) {
          unresolvedLine(entry, 'Use um perfil ou uma busca de uma tag do Danbooru ou do Pixiv.');
          continue;
        }
        if (visited.has(target.url) || readRows().some(row => row.url === target.url)) {
          duplicates++;
          continue;
        }
        if (!stopped && (isBusy() || document.hidden)) stopped = 'A consulta foi interrompida. Tente novamente.';
        if (stopped || rows.length >= maxFollowSources) {
          unresolvedLine(entry, stopped || `O limite de ${maxFollowSources} fontes acompanhadas foi atingido.`);
          continue;
        }
        if (pixivRefused && target.platform === 'pixiv') {
          unresolvedLine(entry, 'A consulta ao Pixiv ficou pendente após a falha no link anterior.');
          continue;
        }
        bundleStatus.textContent = 'Verificando link ' + (index + 1) + ' de ' + lines.length + '…';
        if (queries++) await pause(1000, signal);
        try {
          const { source, items } = await readFollow(target, getFilters(), send, signal);
          const saved = readRows();
          if (saved.some(row => row.url === source.url)) {
            visited.add(target.url);
            duplicates++;
            continue;
          }
          if (saved.length >= maxFollowSources) {
            unresolvedLine(entry, `O limite de ${maxFollowSources} fontes acompanhadas foi atingido.`);
            continue;
          }
          const latest = send ? recentItems(items, { platform: source.platform, after: 0 }, 0, true).sort(newestFirst).slice(0, maxFollowRecent) : [];
          if (!writeRows([...saved, followRow(source, latest)])) {
            stopped = 'O navegador não conseguiu salvar o acompanhamento.';
            unresolvedLine(entry, stopped);
            continue;
          }
          visited.add(target.url);
          added.add(source.url);
        } catch (error) {
          signal.throwIfAborted();
          unresolvedLine(entry, error.message || 'Não foi possível consultar este link.');
          if (pixivUnavailable(error)) pixivRefused = true;
          else if ([401, 403, 429].includes(error.status)) stopped = 'A Íris interrompeu a consulta. Tente novamente mais tarde.';
        }
      }
      links.value = unresolved.join('\n');
      bundleErrors.hidden = !unresolved.length;
      await syncHistory();
      bundleStatus.textContent = added.size + (added.size === 1 ? ' fonte adicionada.' : ' fontes adicionadas.') +
        (duplicates ? ' ' + duplicates + (duplicates === 1 ? ' link repetido ou já acompanhado.' : ' links repetidos ou já acompanhados.') : '') +
        (unresolved.length ? ' Revise os links que ficaram no campo.' : '');
    } catch (error) {
      if (!signal.aborted) bundleStatus.textContent = error.message || 'A consulta foi interrompida.';
      return;
    } finally {
      job = null;
      render();
    }

    if (send && added.size && !isBusy() && !document.hidden) {
      const keys = new Set(readRows().filter(row => added.has(row.url)).flatMap(row => row.items.filter(item => item.initial)
        .map(item => item.historyKey)));
      const items = visibleItems().filter(item => keys.has(item.historyKey));
      if (items.length && !exportBatch.state().resumable) {
        get('following').open = true;
        await exportBatch.start(items);
      } else {
        bundleStatus.textContent += items.length ? ' Retome o envio guardado antes de iniciar outro.'
          : ' Nenhuma ilustração recente para enviar com os filtros atuais.';
      }
    }
  });
  bundleToggle.addEventListener('click', () => {
    const opening = bundlePanel.hidden;
    bundlePanel.hidden = !opening;
    bundleToggle.setAttribute('aria-expanded', String(opening));
    if (!opening) return;
    if (!links.value.trim() && followingUrl(field.value)) links.value = field.value.trim();
    syncControls();
    links.focus();
  });
  bundleToggle.disabled = false;
  links.addEventListener('input', () => syncControls());
  sendRecent.addEventListener('change', () => syncControls());

  follow.addEventListener('click', () => {
    if (!current || job || isBusy()) return;
    const saved = readRows();
    if (saved.some(row => row.url === current.url)) { render(); return; }
    if (saved.length >= maxFollowSources) { status.textContent = `Você já acompanha ${maxFollowSources} fontes.`; return; }
    if (!writeRows([...saved, followRow(current)])) return;
    status.textContent = 'Agora acompanhando ' + current.tag + '.';
    get('following').open = true;
  });
  update.addEventListener('click', () => void refresh(true));
  rights.addEventListener('change', () => syncControls());
  save.addEventListener('click', () => {
    if (isBusy() || job) return;
    if (exportBatch.state().resumable) void exportBatch.resume();
    else if (rights.checked) {
      const items = visibleItems();
      if (items.length) void exportBatch.start(items);
    }
  });
  cancel.addEventListener('click', exportBatch.cancel);
  seen.addEventListener('click', () => {
    readRows();
    const marked = new Set(visibleItems().slice(0, maxZipItems).map(item => item.historyKey));
    if (writeRows(rows.map(row => ({ ...row, items: row.items.filter(item => !marked.has(item.historyKey)) })))) {
      status.textContent = 'Ilustrações exibidas marcadas como vistas.';
    }
  });
  window.addEventListener('storage', event => { if (event.key === key) { readRows(); void syncHistory(); } });
  document.addEventListener('visibilitychange', () => void refresh());
  const timer = setInterval(() => void refresh(), interval);
  window.addEventListener('pagehide', event => {
    job?.abort();
    if (!event.persisted) clearInterval(timer);
  });
  readRows();
  void syncHistory();
  void refresh();
  return {
    setSource(source) { current = source; render(); },
    refreshView: render,
    syncControls,
    syncHistory,
  };
}
