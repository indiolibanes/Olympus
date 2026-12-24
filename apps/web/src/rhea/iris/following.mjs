import { irisStorageLifetime, irisStorageName, readIrisOwner } from './local-owner.mjs';
import { visibleContent } from './content.mjs';
import { maxFollowRecent, maxZipItems } from './limits.mjs';
import { mountFollowingLists } from './FollowingLists.tsx';
import { mountFollowedTransfer } from './FollowedTransfer.tsx';

const interval = 15 * 60_000;
const maxFollows = 50;
const maxFollowLinks = 20;
const danbooru = new Set(['https://danbooru.donmai.us', 'https://safebooru.donmai.us']);
const historyKeys = rows => rows.flatMap(row => row.items.map(item => item.historyKey));
const cursored = n => Number.isSafeInteger(n) && n >= 0;
const newestFirst = (a, b) => b.postId - a.postId;

function allowedUrl(value, path) {
  try {
    const url = new URL(value);
    return danbooru.has(url.origin) && !url.username && !url.password && path.test(url.pathname);
  } catch { return false; }
}

function followingUrl(value) {
  if (!allowedUrl(value, /^\/(?:posts\/?|(?:artists|users)\/\d+\/?)?$/)) return null;
  const url = new URL(value);
  const profile = /^\/(artists|users)\/(\d+)/.exec(url.pathname);
  if (profile) return url.origin + '/' + profile[1] + '/' + profile[2];
  const tag = url.searchParams.get('tags')?.trim();
  return /^(?:user:)?[\p{L}\p{N}_.()'-]{1,120}$/u.test(tag ?? '')
    ? url.origin + '/posts?' + new URLSearchParams({ tags: tag }) : null;
}

function followRow(source, items = []) {
  return { ...source, after: source.latestId, items, followedAt: Math.floor(Date.now() / 1000) * 1000 };
}

function recentItems(items, row, batch, initial = false) {
  return items.filter(item => cursored(item.postId) && item.postId > row.after &&
    (initial || item.postedAt >= row.followedAt) && typeof item.historyKey === 'string' &&
    allowedUrl(item.page, /^\/posts\/\d+$/)).map(item => ({
    postId: item.postId, historyKey: item.historyKey, page: item.page, batch, ...(initial && { initial: true }),
    title: item.title || 'Publicação #' + item.postId, adult: item.adult, rating: item.rating, ai: item.ai,
    preview: /^https:\/\/cdn\.donmai\.us\//.test(item.preview ?? '') ? item.preview : null,
  }));
}

export function mountFollowing({ api, pause, readHistory, getFilters, isBusy, isSending = () => false, open, exportBatch }) {
  const get = id => document.getElementById('iris-' + id);
  const follow = get('follow'), title = get('following-title'), update = get('following-update');
  const status = get('following-status'), list = get('following-tags'), grid = get('following-grid');
  const seen = get('following-seen'), empty = get('following-empty');
  const photos = get('following-photos'), photosTitle = get('following-photos-title');
  const manage = get('following-manage');
  const rights = get('following-rights'), rightsLabel = get('following-rights-label');
  const field = get('url'), bundleToggle = get('bundle-toggle'), bundlePanel = get('bundle-panel');
  const bundle = get('following-bundle'), links = get('following-links'), sendRecent = get('following-send-recent');
  const add = get('following-add'), bundleStatus = get('following-bundle-status'), bundleErrors = get('following-bundle-errors');
  const key = () => irisStorageName('iris-following-v1');
  const renderLists = mountFollowingLists(list, grid, { open, unfollow });
  const exportView = mountFollowedTransfer(get('following-transfer'), get('following-pause-action'), {
    send: sendFollowed,
    pause: exportBatch.cancel,
  });
  let current = null, job = null, lastCheck = 0, downloaded = new Set();
  let rows = [];

  function readRows() {
    const name = key();
    if (!name) return rows = [];
    try {
      const value = JSON.parse(localStorage.getItem(name) || '[]');
      if (Array.isArray(value)) rows = value.filter(row => row && typeof row.tag === 'string' &&
        allowedUrl(row.url, /^\/posts$/) && cursored(row.after) && cursored(row.followedAt) &&
        Array.isArray(row.items)).slice(0, maxFollows);
    } catch { status.dataset.state = 'error'; status.textContent = 'Não foi possível abrir as tags salvas neste navegador.'; }
    return rows;
  }

  function writeRows(value, renderOptions) {
    const name = key();
    if (!name) {
      status.dataset.state = 'error';
      status.textContent = 'Entre novamente no Olympus para guardar o acompanhamento.';
      return false;
    }
    try { localStorage.setItem(name, JSON.stringify(value)); }
    catch {
      status.dataset.state = 'error';
      status.textContent = 'Não foi possível salvar o acompanhamento neste navegador.';
      return false;
    }
    rows = value;
    render(renderOptions);
    return true;
  }

  function unfollow(row) {
    if (!writeRows(readRows().filter(saved => saved.url !== row.url), { syncTags: true })) return;
    status.dataset.state = 'success';
    status.textContent = 'Você deixou de acompanhar ' + row.tag + '.';
    const nextAction = list.querySelector('button:not([disabled])');
    (nextAction ?? title).focus();
  }

  function visibleItems() {
    const items = new Map();
    const filters = getFilters();
    const newestBatch = Math.max(0, ...rows.map(row => cursored(row.lastBatch) ? row.lastBatch : 0));
    for (const row of rows) {
      for (const item of row.items) {
        if (item && (item.initial || !newestBatch || item.batch === newestBatch) && !downloaded.has(item.historyKey) && !items.has(item.historyKey) &&
            visibleContent(item, filters) && allowedUrl(item.page, /^\/posts\/\d+$/)) {
          items.set(item.historyKey, { ...item, tag: row.tag });
        }
      }
    }
    return [...items.values()].sort(newestFirst);
  }

  function syncControls(items = visibleItems()) {
    const { running, resumable } = exportBatch.state();
    const locked = Boolean(job) || isBusy();
    const visible = items.length > 0 || resumable;
    follow.hidden = !current;
    const followed = rows.some(row => row.url === current?.url);
    follow.textContent = followed ? 'Tag acompanhada' : 'Acompanhar esta tag';
    follow.disabled = Boolean(job) || isBusy() || followed;
    add.disabled = Boolean(job) || isBusy() || (sendRecent.checked && isSending()) || !links.value.trim();
    add.textContent = sendRecent.checked ? 'Acompanhar e enviar ao Drive' : 'Acompanhar links';
    links.readOnly = Boolean(job);
    sendRecent.disabled = Boolean(job) || isBusy();
    update.disabled = Boolean(job) || isBusy() || !rows.length;
    seen.disabled = Boolean(job) || isBusy() || isSending() || !items.length;
    rightsLabel.hidden = !visible || resumable;
    rights.disabled = locked || isSending();
    exportView.show({ visible, running, resumable, disabled: locked || isSending() || (!resumable && !rights.checked) });
  }

  function render({ syncTags = false } = {}) {
    const items = visibleItems();
    title.textContent = 'Novas ilustrações' + (items.length ? ' (' + items.length + ')' : '');
    syncControls(items);
    photos.hidden = !items.length;
    if (!items.length) photos.open = false;
    photosTitle.textContent = 'Ilustrações novas (' + Math.min(items.length, maxZipItems) + ')';
    empty.hidden = rows.length > 0;
    manage.hidden = !rows.length;
    renderLists(rows, items.slice(0, maxZipItems), syncTags);
  }

  async function syncHistory() {
    try {
      const history = await readHistory([...new Set(historyKeys(rows))]);
      downloaded = new Set([...history].filter(([, item]) => item.downloadAt).map(([id]) => id));
    } catch { /* The feed remains available when download history cannot be read. */ }
    render();
  }

  async function refresh(manual = false) {
    await readIrisOwner();
    readRows();
    if (!rows.length || job || isBusy() || (!manual && (document.hidden || Date.now() - lastCheck < interval))) return;
    if (manual) photos.open = false;
    const { signal } = job = new AbortController();
    const batch = lastCheck = Date.now();
    status.textContent = 'Consultando o Danbooru…';
    status.dataset.state = 'working';
    render();
    let paused = false;
    let failed = false;
    try {
      for (const [index, row] of [...rows].entries()) {
        if (index) await pause(1000, signal);
        if (isBusy() || document.hidden) { failed = true; break; }
        try {
          const response = await api({ mode: 'scan', url: row.url, after: row.after, hideAdult: false, hideAi: false }, signal);
          const data = await response.json();
          const after = data.follow?.latestId;
          if (data.follow?.url !== row.url || !cursored(after) || after <= row.after) continue;
          const saved = readRows();
          const latest = saved.find(entry => entry.url === row.url);
          if (!latest || latest.after !== row.after || latest.followedAt !== row.followedAt) continue;
          const fresh = recentItems(data.items, row, batch);
          if (!writeRows(saved.map(entry => entry === latest ? { ...entry, after,
            ...(fresh.length && { lastBatch: batch }),
            items: [...fresh, ...entry.items].sort(newestFirst).slice(0, maxFollowRecent),
          } : entry))) { failed = true; break; }
        } catch (error) {
          signal.throwIfAborted();
          failed = true;
          if ([401, 403, 429].includes(error.status)) { paused = true; break; }
        }
      }
      await syncHistory();
      const items = visibleItems();
      const found = items.filter(item => item.batch === batch).length;
      status.dataset.state = paused || failed ? 'partial' : 'success';
      status.textContent = paused ? 'O Danbooru interrompeu a consulta. As novidades já encontradas foram mantidas.'
        : failed ? 'A consulta ficou incompleta. Tente atualizar novamente.'
          : found ? found + (found === 1 ? ' nova ilustração encontrada.' : ' novas ilustrações encontradas.')
            : items.length ? 'Nenhuma novidade nesta consulta. Há ilustrações aguardando envio.'
              : 'Nenhuma ilustração nova com os filtros atuais.';
    } catch (error) {
      status.dataset.state = 'error';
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
      return value ? [{ value, line: index + 1, url: followingUrl(value) }] : [];
    });
    if (!lines.length) return;
    bundleErrors.replaceChildren();
    bundleErrors.hidden = true;
    if (lines.length > maxFollowLinks) {
      bundleStatus.dataset.state = 'error';
      bundleStatus.textContent = 'Cole até ' + maxFollowLinks + ' links por vez.';
      return;
    }

    const send = sendRecent.checked;
    const { signal } = job = new AbortController();
    const added = new Set(), visited = new Set();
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
        if (!entry.url) {
          unresolvedLine(entry, 'Use um perfil ou uma busca de uma tag do Danbooru.');
          continue;
        }
        if (visited.has(entry.url) || readRows().some(row => row.url === entry.url)) {
          duplicates++;
          continue;
        }
        if (!stopped && (isBusy() || document.hidden)) stopped = 'A consulta foi interrompida. Tente novamente.';
        if (stopped || rows.length >= maxFollows) {
          unresolvedLine(entry, stopped || 'O limite de ' + maxFollows + ' tags acompanhadas foi atingido.');
          continue;
        }
        bundleStatus.dataset.state = 'working';
        bundleStatus.textContent = 'Verificando link ' + (index + 1) + ' de ' + lines.length + '…';
        if (queries++) await pause(1000, signal);
        try {
          const response = await api({ mode: 'scan', url: entry.url, followPreview: true, latestOnly: !send, ...getFilters() }, signal);
          const data = await response.json();
          const source = data.follow;
          if (data.platform !== 'danbooru' || !source || followingUrl(source.url) !== source.url ||
              typeof source.tag !== 'string' || !cursored(source.latestId) || !Array.isArray(data.items)) {
            throw new Error('A fonte não retornou uma tag válida para acompanhar.');
          }
          const saved = readRows();
          if (saved.some(row => row.url === source.url)) {
            visited.add(entry.url);
            duplicates++;
            continue;
          }
          if (saved.length >= maxFollows) {
            unresolvedLine(entry, 'O limite de ' + maxFollows + ' tags acompanhadas foi atingido.');
            continue;
          }
          const latest = send ? recentItems(data.items, { after: 0 }, 0, true).sort(newestFirst).slice(0, maxFollowRecent) : [];
          if (!writeRows([...saved, followRow(source, latest)])) {
            stopped = 'O navegador não conseguiu salvar o acompanhamento.';
            unresolvedLine(entry, stopped);
            continue;
          }
          visited.add(entry.url);
          added.add(source.url);
        } catch (error) {
          signal.throwIfAborted();
          unresolvedLine(entry, error.message || 'Não foi possível consultar este link.');
          if ([401, 403, 429].includes(error.status)) stopped = 'A fonte interrompeu a consulta. Tente novamente mais tarde.';
        }
      }
      links.value = unresolved.join('\n');
      bundleErrors.hidden = !unresolved.length;
      await syncHistory();
      bundleStatus.dataset.state = unresolved.length ? 'partial' : 'success';
      bundleStatus.textContent = added.size + (added.size === 1 ? ' tag adicionada.' : ' tags adicionadas.') +
        (duplicates ? ' ' + duplicates + (duplicates === 1 ? ' link repetido ou já acompanhado.' : ' links repetidos ou já acompanhados.') : '') +
        (unresolved.length ? ' Revise os links que ficaram no campo.' : '');
    } catch (error) {
      bundleStatus.dataset.state = 'error';
      if (!signal.aborted) bundleStatus.textContent = error.message || 'A consulta foi interrompida.';
      return;
    } finally {
      job = null;
      render();
    }

    if (send && added.size && !isBusy() && !isSending() && !document.hidden) {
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
    if (saved.length >= maxFollows) {
      status.dataset.state = 'partial';
      status.textContent = 'Você já acompanha ' + maxFollows + ' tags. Remova uma para acompanhar outra.';
      get('following').open = true;
      manage.open = true;
      status.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (!writeRows([...saved, followRow(current)])) {
      get('following').open = true;
      status.scrollIntoView({ block: 'nearest' });
      return;
    }
    status.dataset.state = 'success';
    status.textContent = 'Agora acompanhando ' + current.tag + '.';
    get('following').open = true;
  });
  update.addEventListener('click', () => void refresh(true));
  rights.addEventListener('change', () => syncControls());
  function sendFollowed() {
    if (isBusy() || job) return;
    if (exportBatch.state().resumable) void exportBatch.resume();
    else if (rights.checked) {
      const items = visibleItems();
      if (items.length) void exportBatch.start(items);
    }
  }
  seen.addEventListener('click', () => {
    readRows();
    const marked = new Set(visibleItems().slice(0, maxZipItems).map(item => item.historyKey));
    if (writeRows(rows.map(row => ({ ...row, items: row.items.filter(item => !marked.has(item.historyKey)) })))) {
      status.dataset.state = 'success';
      status.textContent = 'Ilustrações exibidas marcadas como vistas.';
    }
  });
  window.addEventListener('storage', event => { if (event.key && event.key === key()) { readRows(); void syncHistory(); } });
  document.addEventListener('visibilitychange', () => void refresh());
  const timer = setInterval(() => void refresh(), interval);
  window.addEventListener('pagehide', event => {
    job?.abort();
    if (!event.persisted) clearInterval(timer);
  });
  void readIrisOwner().then(() => {
    readRows();
    void syncHistory();
    void refresh();
  });
  irisStorageLifetime.addEventListener('abort', () => job?.abort(), { once: true });
  return {
    setSource(source) { current = source; render(); },
    refreshView: render,
    reportExport: exportView.report,
    reportStage: exportView.stage,
    focusExport: exportView.focus,
    syncControls,
    syncHistory,
  };
}
