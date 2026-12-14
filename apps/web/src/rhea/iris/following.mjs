import { visibleContent } from './content.mjs';
import { maxZipItems } from './limits.mjs';

const interval = 15 * 60_000;
const maxFollows = 20;
const recentPerTag = 60;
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

function recentItems(items, row, batch) {
  return items.filter(item => cursored(item.postId) && item.postId > row.after &&
    item.postedAt >= row.followedAt && typeof item.historyKey === 'string' &&
    allowedUrl(item.page, /^\/posts\/\d+$/)).map(item => ({
    postId: item.postId, historyKey: item.historyKey, page: item.page, batch,
    title: item.title || 'Publicação #' + item.postId, adult: item.adult, rating: item.rating, ai: item.ai,
    preview: /^https:\/\/cdn\.donmai\.us\//.test(item.preview ?? '') ? item.preview : null,
  }));
}

export function mountFollowing({ storage, api, pause, readHistory, getFilters, isBusy, open, exportBatch }) {
  const get = id => document.getElementById('iris-' + id);
  const follow = get('follow'), title = get('following-title'), update = get('following-update');
  const status = get('following-status'), list = get('following-tags'), grid = get('following-grid');
  const seen = get('following-seen'), empty = get('following-empty');
  const photos = get('following-photos'), photosTitle = get('following-photos-title');
  const manage = get('following-manage'), save = get('following-export'), cancel = get('following-cancel');
  const rights = get('following-rights'), rightsLabel = get('following-rights-label');
  const key = storage + '-iris-following-v1';
  let current = null, job = null, lastCheck = 0, downloaded = new Set();
  let rows = [];

  function readRows() {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(value)) rows = value.filter(row => row && typeof row.tag === 'string' &&
        allowedUrl(row.url, /^\/posts$/) && cursored(row.after) && cursored(row.followedAt) &&
        Array.isArray(row.items)).slice(0, maxFollows);
    } catch { status.textContent = 'Não foi possível abrir as tags salvas neste navegador.'; }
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
        if (item && (!newestBatch || item.batch === newestBatch) && !downloaded.has(item.historyKey) && !items.has(item.historyKey) &&
            visibleContent(item, filters) && allowedUrl(item.page, /^\/posts\/\d+$/)) {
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
    follow.disabled = isBusy() || followed;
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
      controls.append(action('Abrir busca', () => open(row.url), 'Abrir busca de ' + row.tag),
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

  async function refresh(manual = false) {
    readRows();
    if (!rows.length || job || isBusy() || (!manual && (document.hidden || Date.now() - lastCheck < interval))) return;
    if (manual) photos.open = false;
    const { signal } = job = new AbortController();
    const batch = lastCheck = Date.now();
    status.textContent = 'Consultando o Danbooru…';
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
            items: [...fresh, ...entry.items].sort(newestFirst).slice(0, recentPerTag),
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
      status.textContent = paused ? 'O Danbooru interrompeu a consulta. As novidades já encontradas foram mantidas.'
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

  follow.addEventListener('click', () => {
    if (!current || isBusy()) return;
    const saved = readRows();
    if (saved.some(row => row.url === current.url)) { render(); return; }
    if (saved.length >= maxFollows) { status.textContent = 'Você já acompanha 20 tags.'; return; }
    if (!writeRows([...saved, { ...current, after: current.latestId, items: [],
      followedAt: Math.floor(Date.now() / 1000) * 1000 }])) return;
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
