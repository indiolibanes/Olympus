// Scrinium Scriptorium · shell: three regions, navigation, inspector, appearance and discreet sync states.
// It only reads what the vault logic (vault.js) offers through `host`; the encrypted engine is not touched here.
(function (global) {
  'use strict';
  const B = global.ScriniumBlocks;
  const $ = id => document.getElementById(id);
  const PREF_KEY = 'scrinium.scriptorium.ui.v1', FAV_KEY = 'scrinium.scriptorium.fav.v1';
  const root = document.documentElement, app = $('app');
  const wideQuery = global.matchMedia?.('(min-width: 1100px)') ?? {matches: true, addEventListener() {}};
  let host = null, editor = null;

  // ---- interface preferences (never note content) ---------------------------------
  const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) ?? {}; } catch { return {}; } })();
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* Storage can be unavailable. */ } };
  const favs = new Set((() => { try { return JSON.parse(localStorage.getItem(FAV_KEY)) ?? []; } catch { return []; } })());
  const saveFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs])); } catch { /* Same. */ } };

  // ---- small helpers --------------------------------------------------------------
  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const baseName = p => p.split('/').pop().replace(/\.md$/i, '');
  const dirName = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
  const isConflict = p => /(^|\/)Conflito Scrinium - /.test(p);
  const notesList = () => host?.session()?.notes() ?? [];
  const time = ms => new Date(ms).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = id => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.append(u); return s;
  };
  const meta = text => { try { return global.ScriniumEditorial.readMetadata(text).meta ?? {}; } catch { return {}; } };
  const sha = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');

  // ---- note index: link resolution, tabs, recents ---------------------------------
  let index = null;
  const dirty = () => { index = null; };
  function ensureIndex() {
    if (index) return index;
    const byPath = new Map(), byBase = new Map();
    for (const p of notesList()) {
      const noExt = p.replace(/\.md$/i, '');
      byPath.set(fold(noExt), p);
      const b = fold(baseName(p));
      if (!byBase.has(b) || p.length < byBase.get(b).length) byBase.set(b, p);
    }
    return (index = {byPath, byBase});
  }
  function resolve(target) {
    const t = fold(String(target).split('#')[0].split('|')[0].trim().replace(/\.md$/i, ''));
    if (!t) return host?.current() ?? null;
    const i = ensureIndex();
    return i.byPath.get(t) ?? i.byBase.get(t.split('/').pop()) ?? null;
  }
  let atHome = true;
  let tabs = [], recents = [], lastPath, lastMode, wasDraft = false, lastChip, announced;

  // ---- panels, drawers and splitters -------------------------------------------------
  const wide = () => wideQuery.matches;
  function setPanel(side, open, persist = true) {
    const panelEl=$(side==='left'?'sidebar':'inspector');const wasFocused=panelEl.contains(document.activeElement);
    if (!wide() && open) { const other = side === 'left' ? 'right' : 'left'; app.dataset[other] = 'closed'; }
    app.dataset[side] = open ? 'open' : 'closed';
    const btn = $(side === 'left' ? 'toggle-left' : 'toggle-right');
    btn.setAttribute('aria-expanded', String(open));
    for (const s of ['left', 'right']) $(s === 'left' ? 'toggle-left' : 'toggle-right').setAttribute('aria-expanded', String(app.dataset[s] === 'open'));
    if (persist && wide()) { prefs[side] = open; savePrefs(); }
    $('scrim').hidden = wide() || (app.dataset.left !== 'open' && app.dataset.right !== 'open');
    $('sidebar').inert=!isOpen('left');$('inspector').inert=!isOpen('right');
    if(!open&&wasFocused)btn.focus({preventScroll:true});
    placeSplitters();
  }
  const isOpen = side => app.dataset[side] === 'open';
  function applyLayout() {
    if (wide()) { setPanel('left', prefs.left ?? true, false); setPanel('right', prefs.right ?? global.innerWidth >= 1280, false); }
    else { app.dataset.left = 'closed'; app.dataset.right = 'closed'; setPanel('left', false, false); setPanel('right', false, false); }
    if (prefs.leftW) app.style.setProperty('--left-open', prefs.leftW + 'px');
    if (prefs.rightW) app.style.setProperty('--right-open', prefs.rightW + 'px');
  }
  const splitters = {};
  function buildSplitters() {
    const ws = $('workspace-content');
    const make = (side, min, max, label) => {
      const s = el('div', 'splitter'); s.setAttribute('role', 'separator'); s.setAttribute('aria-orientation', 'vertical'); s.tabIndex = 0;
      s.setAttribute('aria-label', label); ws.append(s); splitters[side] = s;
      const width = () => parseFloat(getComputedStyle(side === 'left' ? $('sidebar') : $('inspector')).width);
      const set = w => {
        w = Math.round(Math.max(min, Math.min(Math.min(max, global.innerWidth * .4), w)));
        app.style.setProperty(side === 'left' ? '--left-open' : '--right-open', w + 'px');
        prefs[side === 'left' ? 'leftW' : 'rightW'] = w; s.setAttribute('aria-valuenow', String(w)); placeSplitters();
      };
      s.setAttribute('aria-valuemin', String(min)); s.setAttribute('aria-valuemax', String(max));
      s.addEventListener('pointerdown', e => {
        e.preventDefault(); s.setPointerCapture(e.pointerId); s.classList.add('drag'); ws.classList.add('resizing');
        const box = ws.getBoundingClientRect();
        const move = ev => set(side === 'left' ? ev.clientX - box.left : box.right - ev.clientX);
        const up = () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); s.removeEventListener('pointercancel', up); s.classList.remove('drag'); ws.classList.remove('resizing'); savePrefs(); };
        s.addEventListener('pointermove', move); s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
      });
      s.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); const dir = (e.key === 'ArrowRight' ? 1 : -1) * (side === 'left' ? 1 : -1);
        set(width() + dir * 16); savePrefs();
      });
    };
    make('left', 224, 448, 'Largura da navegação'); make('right', 256, 512, 'Largura do inspetor');
  }
  function placeSplitters() {
    if (!splitters.left) return;
    const show = wide() && !app.dataset.immersive;
    splitters.left.hidden = !show || !isOpen('left'); splitters.right.hidden = !show || !isOpen('right');
    splitters.left.style.left = 'calc(var(--left-w) - .25rem)'; splitters.right.style.right = 'calc(var(--right-w) - .25rem)';
  }

  // ---- popovers -----------------------------------------------------------------------
  const pops = [];
  function popover(button, pop, onOpen) {
    pops.push({button, pop});
    button.addEventListener('click', () => {
      const open = pop.hidden;
      closePops();
      if (open) { pop.hidden = false; button.setAttribute('aria-expanded', 'true'); onOpen?.(); pop.querySelector('button:not([disabled]):not([hidden]),input:not([disabled]),select:not([disabled])')?.focus({preventScroll:true}); }
    });
  }
  function closePops(except) {
    for (const p of pops) if (p.pop !== except && !p.pop.hidden) { p.pop.hidden = true; p.button.setAttribute('aria-expanded', 'false'); }
  }
  document.addEventListener('pointerdown', e => {
    for (const p of pops) if (!p.pop.hidden && !p.pop.contains(e.target) && !p.button.contains(e.target)) { p.pop.hidden = true; p.button.setAttribute('aria-expanded', 'false'); }
    const nn = $('new-note'); if (nn.open && !nn.contains(e.target)) nn.open = false;
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    for (const p of pops) if (!p.pop.hidden) { p.pop.hidden = true; p.button.setAttribute('aria-expanded', 'false'); p.button.focus(); e.preventDefault(); return; }
  });

  // ---- appearance -----------------------------------------------------------------------
  function setTheme(t) {
    root.dataset.theme = t; prefs.theme = t; savePrefs();
    for (const b of document.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-checked', String(b.dataset.themeChoice === t));
  }
  function setDensity(d) {
    root.dataset.density = d; prefs.density = d; savePrefs();
    for (const b of document.querySelectorAll('[data-density-choice]')) b.setAttribute('aria-checked', String(b.dataset.densityChoice === d));
    editorFit();
  }

  // ---- sync chip: local changes, sending, confirmed revision, expired connection, conflict --------
  const CHIP = {
    local: 'Alterações locais', sending: 'Enviando…', confirmed: 'Revisão confirmada',
    expired: 'Conexão expirada', conflict: 'Conflito', error: 'Falha no envio'
  };
  function chipState() {
    const st = host.status();
    if (!st.unlocked) return null;
    if (!st.usable) return 'expired';
    if (notesList().some(isConflict)) return 'conflict';
    if ((st.syncing || st.activity) && wasDraft) return 'sending';
    if (st.error) return 'error';
    if (st.draft) return 'local';
    return 'confirmed';
  }
  function updateChip() {
    if (!host) return;
    const st = host.status();
    if (!st.syncing && !st.activity) wasDraft = st.draft;
    const state = chipState(); if (!state) return;
    const chip = $('sync-chip');
    const label = state === 'local' && st.kept ? 'Salvo no aparelho' : CHIP[state];
    if ($('sync-label').textContent !== label) { $('sync-label').textContent = label; chip.setAttribute('aria-label', 'Sincronização: ' + label); }
    if (state === lastChip) {
      if (!$('sync-pop').hidden && state==='error') fillSyncPop();
      return;
    }
    if (state === 'confirmed' && lastChip === 'sending') celebrate(chip);
    lastChip = state;
    chip.dataset.state = state;
    $('sync-renew').hidden = state !== 'expired'; $('sync-conflicts').hidden = state !== 'conflict';
    $('sync-now').hidden = state === 'expired';
    if (!$('sync-pop').hidden) fillSyncPop();
    // The live region speaks only on a real change, never while typing.
    if (state !== 'local' && state !== announced && !(state === 'confirmed' && announced === undefined)) live(CHIP[state] + '.');
    announced = state;
  }
  let arrivedTimer;
  function celebrate(chip) {
    clearTimeout(arrivedTimer);
    chip.classList.add('arrived'); app.classList.add('arrived');
    arrivedTimer = setTimeout(() => { chip.classList.remove('arrived'); app.classList.remove('arrived'); }, 800);
  }
  function fillSyncPop() {
    const st = host.status(), last = host.receipts()[0], state = lastChip;
    const conflicts = notesList().filter(isConflict).length;
    const text = {
      local: (st.kept ? 'Rascunho salvo neste aparelho, cifrado. ' : 'Há alterações locais. ') +
        'As edições são agrupadas: o Drive recebe no máximo uma revisão a cada 3 minutos enquanto você escreve. Para enviar já, use Sincronizar.',
      sending: 'Enviando a revisão cifrada em segundo plano. Você pode continuar editando.',
      confirmed: last ? 'Última revisão confirmada às ' + time(last.at) + ' · ' + last.notes + ' notas.' : 'Nenhuma alteração pendente.',
      expired: 'A conexão com o Google expirou. O rascunho continua aberto neste navegador e segue para o Drive depois de renovar.',
      conflict: conflicts + ' versão(ões) em conflito preservada(s). Nenhuma foi sobrescrita; resolva no Obsidian ou abra a nota marcada.',
      error: (st.error || 'O envio falhou.') + (st.retrying
        ? ' Nova tentativa automática agendada.' : ' Use Sincronizar agora para tentar novamente.')
    }[state] ?? '';
    $('sync-detail').textContent = text;
  }
  const liveRegion = el('div', 'sr-only'); liveRegion.setAttribute('role', 'status'); liveRegion.setAttribute('aria-live', 'polite');
  function live(text) { liveRegion.textContent = ''; setTimeout(() => { liveRegion.textContent = text; }, 40); }

  // Routine messages recede on their own; errors and conflicts stay until read.
  let toastTimer;
  function onSay(kind) {
    const t = $('google-status'); t.classList.remove('quiet', 'leaving'); clearTimeout(toastTimer);
    if (app.dataset.state === 'open' && (kind === 'info')) toastTimer = setTimeout(() => t.classList.add('quiet'), 6000);
  }

  // ---- navigation: tree, favourites, recents, conflicts -----------------------------------------
  const hashes = new Map();
  const vaultKey = () => host?.vault() ?? '';
  async function ensureHashes() {
    if (!favs.size) return;
    const missing = notesList().filter(p => !hashes.has(p));
    if (!missing.length) return;
    const owner=host.session(),name=vaultKey();
    const values=await Promise.all(missing.map(async p=>[p,await sha(name+'\n'+p)]));
    if(host.session()!==owner)return;for(const [p,h] of values)hashes.set(p,h);
    renderNav(true); if (atHome && host.unlocked()) showDoc();
  }
  const isFav = p => hashes.has(p) && favs.has(hashes.get(p));
  async function toggleFav(p) {
    const owner=host.session();if (!hashes.has(p)){const h=await sha(vaultKey()+'\n'+p);if(host.session()!==owner)return;hashes.set(p,h);}
    const h = hashes.get(p); favs.has(h) ? favs.delete(h) : favs.add(h); saveFavs();
    await ensureHashes(); renderNav(true); if (atHome) showDoc();
  }
  const expanded = new Set();
  let navKey = '', treeGroup = 0;
  function openFolderChain(path) { let d = dirName(path); while (d) { expanded.add(d); d = dirName(d); } }
  function buildTree(paths) {
    const rootNode = {name: '', path: '', dirs: new Map(), files: []};
    for (const p of paths) {
      const parts = p.split('/'); const file = parts.pop(); let n = rootNode, acc = '';
      for (const part of parts) {
        acc = acc ? acc + '/' + part : part;
        if (!n.dirs.has(part)) n.dirs.set(part, {name: part, path: acc, dirs: new Map(), files: []});
        n = n.dirs.get(part);
      }
      n.files.push({name: file.replace(/\.md$/i, ''), path: p});
    }
    return rootNode;
  }
  const byName = (a, b) => a.localeCompare(b, 'pt-BR', {numeric: true, sensitivity: 'base'});
  function fileNode(f, level, current) {
    const li = el('li'); li.setAttribute('role', 'none'); li.dataset.path = f.path;
    const row = el('div', 'node' + (isConflict(f.path) ? ' conflict' : '')); row.tabIndex = -1; row.dataset.path = f.path; row.title = f.path; row.setAttribute('role','treeitem'); row.setAttribute('aria-level',String(level)); row.setAttribute('aria-label',(isConflict(f.path)?'Conflito · ':'')+f.name); row.setAttribute('aria-selected',String(f.path===current));
    if (f.path === current) row.setAttribute('aria-current', 'page');
    row.append(icon('i-file'), el('span', 'name', f.name));
    const star = el('button', 'fav-btn'); star.type = 'button'; star.tabIndex = -1; star.dataset.fav = f.path;
    star.setAttribute('aria-pressed', String(isFav(f.path))); star.setAttribute('aria-label', 'Favoritar ' + f.name); star.append(icon('i-star'));
    row.append(star); li.append(row); return li;
  }
  function dirNode(d, level, current) {
    const li = el('li'); li.setAttribute('role', 'none'); li.dataset.dir = d.path;
    const open = expanded.has(d.path);
    const row = el('div', 'node'); row.tabIndex = -1; row.dataset.dir = d.path; row.setAttribute('role','treeitem'); row.setAttribute('aria-level',String(level)); row.setAttribute('aria-expanded',String(open));
    const twist = icon('i-chevron'); twist.setAttribute('class', 'ic twist');
    row.append(twist, icon('i-folder'), el('span', 'name', d.name)); li.append(row);
    if (open) {const children=childList(d,level+1,current);children.id='tree-group-'+(++treeGroup);row.setAttribute('aria-owns',children.id);li.append(children);}
    return li;
  }
  function childList(node, level, current) {
    const ul = el('ul'); ul.setAttribute('role', 'group');
    for (const name of [...node.dirs.keys()].sort(byName)) ul.append(dirNode(node.dirs.get(name), level, current));
    for (const f of node.files.sort((a, b) => byName(a.name, b.name))) ul.append(fileNode(f, level, current));
    return ul;
  }
  function flatList(listId, sectionId, paths, current) {
    const ul = $(listId), sec = $(sectionId);
    sec.hidden = !paths.length; ul.replaceChildren();
    for (const p of paths) {
      const li = el('li'), b = el('button', 'node' + (isConflict(p) ? ' conflict' : '')); b.type = 'button'; b.dataset.path = p; b.title = p;
      if (p === current) b.setAttribute('aria-current', 'page');
      b.append(icon('i-file'), el('span', 'name', baseName(p)));
      if(isConflict(p))b.setAttribute('aria-label','Conflito · '+baseName(p));
      if (dirName(p)) b.append(el('span', 'dir', dirName(p)));
      li.append(b); ul.append(li);
    }
  }
  function renderNav(force) {
    if (!host) return;
    const paths = notesList(), current = host.current();
    const key = paths.join('\n') + '\u0000' + current + '\u0000' + [...expanded].join('|') + '\u0000' + recents.join('|') + [...favs].join('') + hashes.size;
    if (!force && key === navKey) return;
    navKey = key;
    const tree = $('tree');
    const hadFocus = tree.contains(document.activeElement) ? document.activeElement.dataset.path ?? document.activeElement.dataset.dir : null;
    treeGroup=0; const rootNode = buildTree(paths);
    const frag = childList(rootNode, 1, current); tree.replaceChildren(...frag.childNodes);
    const kept=hadFocus?tree.querySelector(`.node[data-path="${CSS.escape(hadFocus)}"], .node[data-dir="${CSS.escape(hadFocus)}"]`):null;
    const first=kept??tree.querySelector('.node[aria-current="page"]')??tree.querySelector('.node');
    if(first)first.tabIndex=0;
    if(hadFocus)first?.focus({preventScroll:true});
    flatList('list-conflicts', 'sec-conflicts', paths.filter(isConflict), current);
    flatList('list-favorites', 'sec-favorites', paths.filter(isFav), current);
    flatList('list-recents', 'sec-recents', recents.filter(p => paths.includes(p) && p !== current).slice(0, 6), current);
  }
  function openNote(path) {
    if (!host.open(path)) return;
    // The first selected note is already loaded behind Home. Explicitly opening it
    // must count as a visit even when the engine's current path does not change.
    recents = [path, ...recents.filter(p => p !== path)].slice(0, 9);
    atHome = false; showDoc(); syncEditor(); renderNav(); editorFit();
    if (!wide()) setPanel('left', false, false);
  }
  const navBody = $('nav-body');
  $('tree').addEventListener('focusin',e=>{const target=e.target.closest('.node');if(target){for(const node of $('tree').querySelectorAll('.node[tabindex="0"]'))node.tabIndex=-1;target.tabIndex=0;}});
  navBody.addEventListener('click', e => {
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
    const node = e.target.closest('.node'); if (!node) return;
    if (node.dataset.dir !== undefined) { const d = node.dataset.dir; expanded.has(d) ? expanded.delete(d) : expanded.add(d); renderNav(true); $('tree').querySelector(`.node[data-dir="${CSS.escape(d)}"]`)?.focus(); return; }
    if (node.dataset.path) openNote(node.dataset.path);
  });
  $('tree').addEventListener('keydown', e => {
    const nodes = [...$('tree').querySelectorAll('.node')], at = nodes.indexOf(document.activeElement); if (at < 0) return;
    const cur = nodes[at], focusAt = n => { if (!n) return; cur.tabIndex = -1; n.tabIndex = 0; n.focus(); };
    if (e.key === 'ArrowDown') { e.preventDefault(); focusAt(nodes[at + 1]); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusAt(nodes[at - 1]); }
    else if (e.key === 'Home') { e.preventDefault(); focusAt(nodes[0]); }
    else if (e.key === 'End') { e.preventDefault(); focusAt(nodes[nodes.length - 1]); }
    else if (e.key === 'ArrowRight' && cur.dataset.dir !== undefined) { e.preventDefault(); if (!expanded.has(cur.dataset.dir)) { expanded.add(cur.dataset.dir); renderNav(true); } else focusAt(nodes[at + 1]); }
    else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (cur.dataset.dir !== undefined && expanded.has(cur.dataset.dir)) { expanded.delete(cur.dataset.dir); renderNav(true); }
      else { const parent = cur.dataset.path ? dirName(cur.dataset.path) : dirName(cur.dataset.dir); if (parent) focusAt($('tree').querySelector(`.node[data-dir="${CSS.escape(parent)}"]`)); }
    }
    else if (e.key.toLowerCase()==='f' && cur.dataset.path && !e.ctrlKey && !e.metaKey && !e.altKey) {e.preventDefault();toggleFav(cur.dataset.path);}
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cur.click(); }
  });

  // ---- search: content and metadata -------------------------------------------------------------
  const searchCache = new Map();
  let searchTimer;
  const FIELD_KEYS = {tag: ['topics', 'tags'], tags: ['topics', 'tags'], topic: ['topics', 'tags'], topics: ['topics', 'tags'], type: ['type'], tipo: ['type'], status: ['status'], categoria: ['category'], category: ['category'], destino: ['publishTarget'], target: ['publishTarget'], lang: ['language'], idioma: ['language'], autor: ['author'], author: ['author']};
  function parseQuery(q) {
    const words = [], fields = [];
    for (const raw of q.match(/"[^"]+"|\S+/g) ?? []) {
      const t = raw.replace(/^"|"$/g, ''), m = /^([\p{L}]+):(.+)$/u.exec(t);
      if (m && (FIELD_KEYS[fold(m[1])] || ['pasta', 'folder'].includes(fold(m[1])))) fields.push([fold(m[1]), fold(m[2])]); else words.push(fold(t));
    }
    return {words, fields};
  }
  function entryFor(p) {
    const text = host.session().read(p); let e = searchCache.get(p);
    if (!e || e.text !== text) { e = {text, folded: fold(text), meta: meta(text)}; searchCache.set(p, e); }
    return e;
  }
  function snippet(text, folded, word) {
    const at = folded.indexOf(word); if (at < 0) return null;
    const s = Math.max(0, at - 40), out = text.slice(s, at + word.length + 70).replace(/\s+/g, ' ');
    return {s, at: at - s, len: word.length, text: out, lead: s > 0};
  }
  function runSearch() {
    if (!host) return;
    const q = $('note-filter').value.trim(), box = $('search-results'), lists = $('nav-lists');
    if (!q) { box.hidden = true; lists.hidden = false; box.replaceChildren(); return; }
    const {words, fields} = parseQuery(q), hits = [];
    for (const p of notesList()) {
      const name = fold(p), e = entryFor(p); let score = 0, ok = true, snip = null;
      for (const [k, v] of fields) {
        if (k === 'pasta' || k === 'folder') { if (!fold(dirName(p)).includes(v)) ok = false; else score += 1; continue; }
        const hay = FIELD_KEYS[k].map(f => [].concat(e.meta[f] ?? []).map(String).join(' ')).join(' ');
        if (!fold(hay).includes(v)) ok = false; else score += 3;
      }
      if (!ok) continue;
      for (const w of words) {
        if (fold(baseName(p)).includes(w)) score += 5; else if (name.includes(w)) score += 2;
        else if (fold(JSON.stringify(e.meta)).includes(w)) score += 2;
        else if (e.folded.includes(w)) { score += 1; snip = snip ?? snippet(e.text, e.folded, w); }
        else { ok = false; break; }
      }
      if (ok) hits.push({p, score, snip});
    }
    hits.sort((a, b) => b.score - a.score || byName(baseName(a.p), baseName(b.p)));
    lists.hidden = true; box.hidden = false; box.replaceChildren();
    if (!hits.length) { box.append(el('p', 'none', 'Nada encontrado para “' + q + '”. Use também tag:, type:, status: ou pasta:.')); return; }
    for (const h of hits.slice(0, 50)) {
      const b = el('button', 'hit'); b.type = 'button'; b.dataset.path = h.p;
      b.append(el('span', 't', baseName(h.p)));
      const s = el('span', 's');
      if (h.snip) {
        const t = h.snip.text; s.append((h.snip.lead ? '… ' : '') + t.slice(0, h.snip.at));
        s.append(el('mark', '', t.slice(h.snip.at, h.snip.at + h.snip.len))); s.append(t.slice(h.snip.at + h.snip.len));
      } else s.textContent = dirName(h.p) || 'Raiz';
      b.append(s); box.append(b);
    }
    if (hits.length > 50) box.append(el('p', 'none', hits.length + ' resultados; mostrando 50.'));
  }
  $('note-filter').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 160); });
  $('note-filter').addEventListener('keydown', e => {
    if (e.key === 'Escape' && e.target.value) { e.target.value = ''; runSearch(); e.stopPropagation(); }
    if (e.key === 'ArrowDown') { $('search-results').querySelector('.hit')?.focus(); }
  });
  $('search-results').addEventListener('click', e => { const h = e.target.closest('.hit'); if (h) openNote(h.dataset.path); });
  $('search-results').addEventListener('keydown', e => {
    const hits = [...$('search-results').querySelectorAll('.hit')], at = hits.indexOf(document.activeElement); if (at < 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); hits[at + 1]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (hits[at - 1] ?? $('note-filter')).focus(); }
  });

  // ---- document tabs ----------------------------------------------------------------------------
  function renderTabs() {
    const bar = $('doc-tabs'), current = host.current(), paths = notesList();
    const focused=bar.contains(document.activeElement)?document.activeElement.closest('.tab')?.dataset.path:null;
    tabs = tabs.filter(p => paths.includes(p));
    bar.replaceChildren();
    if (tabs.length < 2) return;
    for (const p of tabs) {
      const tab = el('div', 'tab'); tab.setAttribute('role', 'tab'); tab.tabIndex = p === current ? 0 : -1; tab.dataset.path = p;
      tab.setAttribute('aria-selected', String(p === current));tab.setAttribute('aria-controls','doc');tab.setAttribute('aria-label',baseName(p)); tab.title = p;
      tab.append(el('span', 'tt', baseName(p)));
      const x = el('button', 'x'); x.type = 'button'; x.tabIndex = -1; x.dataset.close = p; x.setAttribute('aria-label', 'Fechar ' + baseName(p)); x.append(icon('i-close'));
      tab.append(x); bar.append(tab);
    }
    if(focused)([...bar.querySelectorAll('.tab')].find(t=>t.dataset.path===focused)??bar.querySelector('[aria-selected=true]'))?.focus({preventScroll:true});
  }
  $('doc-tabs').addEventListener('click', e => {
    const close = e.target.closest('[data-close]');
    if (close) {
      e.stopPropagation(); const p = close.dataset.close, at = tabs.indexOf(p); tabs.splice(at, 1);
      if (p === host.current()) { const next = tabs[Math.min(at, tabs.length - 1)]; if (next) host.open(next); }
      renderTabs(); return;
    }
    const tab = e.target.closest('.tab'); if (tab) openNote(tab.dataset.path);
  });
  $('doc-tabs').addEventListener('focusin',e=>{const tab=e.target.closest('.tab');if(tab){for(const t of $('doc-tabs').querySelectorAll('.tab'))t.tabIndex=t===tab?0:-1;}});
  $('doc-tabs').addEventListener('keydown', e => {
    const all = [...$('doc-tabs').querySelectorAll('.tab')], at = all.indexOf(document.activeElement); if (at < 0) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); all[(at + 1) % all.length].focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); all[(at - 1 + all.length) % all.length].focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.open(document.activeElement.dataset.path); }
    else if (e.key === 'Delete') { e.preventDefault(); document.activeElement.querySelector('[data-close]')?.click(); }
  });

  // ---- the document: title, visual editor, reading, Markdown ----------------------------------------
  const edit = $('markdown');
  function editorFit() { if (!edit.hidden) { edit.style.height = 'auto'; edit.style.height = edit.scrollHeight + 'px'; } }
  edit.addEventListener('input', editorFit);
  function syncEditor() {
    if (!host || !editor) return;
    const path = host.current(), mode = host.mode();
    if (!path) { editor.load(''); editorPath = undefined; return; }
    if (mode !== 'visual') { return; }
    const text = host.text();
    if (editorPath !== path) { editor.load(text); editorPath = path; } else editor.refresh(text);
  }
  let editorPath, titleFor;
  function showDoc() {
    const path = host.current();
    const home = atHome && host.unlocked();
    $('doc').hidden = !path || home; $('empty-state').hidden = !!path || home; $('home').hidden = !home;
    $('stage').dataset.view = app.dataset.view = home ? 'home' : 'doc';
    $('crumb').textContent = home || !path ? 'Abrir' : [dirName(path), baseName(path)].filter(Boolean).join(' / ');
    if (home) renderHome();
    $('doc-title').textContent = path ? baseName(path) : '';
    if (path !== titleFor) {
      // A first-level heading that repeats the note name makes the page title redundant.
      titleFor = path;
      const first = path ? B.parse(host.text()).blocks.find(b => b.type !== 'meta') : null;
      $('doc-title').classList.toggle('dup', !!first && first.type === 'heading' && first.level === 1 && fold(B.headingText(first)) === fold(baseName(path)));
    }
    $('page').dataset.has = home ? 'home' : path ? 'doc' : 'empty';
  }

  // ---- home: favourites, recent notes and folders, as cards and rows ------------------------
  let homeFolder = null;
  const HUES = 6;
  const hueOf = name => [...name].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % HUES;
  const excerpt = text => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]( \[[ xX]\])?)\s+/gm, '').replace(/[*_`~]/g, '').trim().slice(0, 320);
  function card(path) {
    const b = el('button', 'card-note' + (isConflict(path) ? ' conflict' : '')); b.type = 'button'; b.dataset.open = path; b.title = path;
    b.setAttribute('aria-label', (isConflict(path) ? 'Conflito · ' : '') + baseName(path));
    // A first heading that repeats the note name adds nothing to the preview.
    let body = excerpt(host.session().read(path)).replace(/==/g, '');
    const [first, ...rest] = body.split('\n');
    if (fold(first) === fold(baseName(path))) body = rest.join('\n').trim();
    b.append(el('span', 'card-title', baseName(path)), el('span', body ? 'card-body' : 'card-body blank', body || 'Nota vazia'));
    return b;
  }
  function shelf(title, paths, hint) {
    const sec = el('section', 'home-section'); sec.append(el('h2', '', title));
    if (!paths.length) { sec.append(el('p', 'home-hint', hint)); return sec; }
    const grid = el('div', 'cards'); grid.append(...paths.map(card)); sec.append(grid); return sec;
  }
  function renderHome() {
    const box = $('home'), paths = notesList();
    const focused = box.contains(document.activeElement) ? {...document.activeElement.dataset} : null;
    const folders = new Map();
    for (const p of paths) { const d = dirName(p); if (d) { const top = d.split('/')[0]; folders.set(top, (folders.get(top) ?? 0) + 1); } }
    if (homeFolder !== null && !folders.has(homeFolder)) homeFolder = null;
    const wrap = el('div', 'home-inner');
    if (homeFolder !== null) {
      const back = el('button', 'btn home-back', 'Início'); back.type = 'button'; back.dataset.folder = ''; back.prepend(icon('i-back'));
      const inside = paths.filter(p => p.startsWith(homeFolder + '/')).sort(byName);
      wrap.append(back, el('h1', '', homeFolder), shelf('Notas', inside.slice(0, 60), ''));
      if (inside.length > 60) wrap.append(el('p', 'home-hint', 'Mostrando 60 de ' + inside.length + '. Use a busca para chegar às demais.'));
    } else {
      wrap.append(el('h1', '', 'Início'));
      const conflicts = paths.filter(isConflict);
      if (conflicts.length) wrap.append(shelf('Conflitos', conflicts, ''));
      wrap.append(shelf('Favoritos', paths.filter(isFav).slice(0, 12), 'Marque uma nota com a estrela para mantê-la por perto.'));
      const recent = recents.filter(p => paths.includes(p));
      const rest = paths.filter(p => !recent.includes(p) && !isConflict(p)).sort((a, b) => byName(baseName(a), baseName(b)));
      wrap.append(shelf(recent.length ? 'Recentes' : 'Notas', (recent.length ? recent : rest).slice(0, 8), 'Este cofre ainda não tem notas. Use o botão + para criar a primeira.'));
      if (folders.size) {
        const sec = el('section', 'home-section'); sec.append(el('h2', '', 'Pastas'));
        const list = el('ul', 'folder-rows');
        for (const name of [...folders.keys()].sort(byName)) {
          const li = el('li'), b = el('button', 'folder-row'); b.type = 'button'; b.dataset.folder = name;
          const ic = icon('i-folder'); ic.setAttribute('class', 'ic hue-' + hueOf(name));
          b.append(ic, el('span', 'name', name), el('span', 'total', String(folders.get(name)))); li.append(b); list.append(li);
        }
        sec.append(list); wrap.append(sec);
      }
    }
    box.replaceChildren(wrap);
    if (focused) [...box.querySelectorAll('button')].find(b => b.dataset.open === focused.open && b.dataset.folder === focused.folder)?.focus({preventScroll: true});
  }
  $('home').addEventListener('click', e => {
    const open = e.target.closest('[data-open]');
    if (open) { openNote(open.dataset.open); return; }
    const folder = e.target.closest('[data-folder]');
    if (folder) { homeFolder = folder.dataset.folder || null; renderHome(); $('page').scrollTop = 0; $('home').querySelector('button')?.focus({preventScroll: true}); }
  });
  function goHome() { atHome = true; homeFolder = null; if (!wide()) { setPanel('left', false, false); setPanel('right', false, false); } showDoc(); $('page').scrollTop = 0; }
  function openSearch() { setPanel('left', true); $('note-filter').focus(); $('note-filter').select(); }
  function read(target, body) {
    if (!B) return false;
    const ctx = {doc: document, resolve, meta: () => document.createDocumentFragment()};
    const frag = document.createDocumentFragment();
    for (const b of B.parse(body).blocks) frag.append(B.renderBlock(b, ctx));
    target.replaceChildren(frag);
    for (const box of target.querySelectorAll('input[type=checkbox]')) { box.disabled = true; box.setAttribute('aria-readonly', 'true'); }
    return true;
  }
  $('note-preview').addEventListener('click', e => {
    const a = e.target.closest('a.wikilink'); if (!a) return;
    e.preventDefault();
    if (a.dataset.note) host.open(a.dataset.note); else host.say('A nota “' + a.dataset.target + '” ainda não existe.', 'info');
  });
  function goHeading(n) {
    const mode = host.mode();
    if (mode === 'read') { $('note-preview').querySelectorAll(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')[n]?.scrollIntoView({block: 'start', behavior: smooth()}); }
    else if (mode === 'visual') { const d = editor.doc(), hs = B.headings(d); if (hs[n]) editor.scrollToBlock(hs[n].index); }
    else {
      const d = B.parse(host.text()), hs = B.headings(d); if (!hs[n]) return;
      let off = d.lead.length; for (let i = 0; i < hs[n].index; i++) off += d.blocks[i].raw.length + d.blocks[i].sep.length;
      const line = host.text().slice(0, off).split('\n').length - 1, lh = parseFloat(getComputedStyle(edit).lineHeight) || 24;
      $('page').scrollTop = edit.offsetTop + line * lh - 80; edit.focus({preventScroll: true}); edit.setSelectionRange(off, off);
    }
    if (!wide()) setPanel('right', false, false);
  }
  const smooth = () => global.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

  // ---- inspector ----------------------------------------------------------------------------------------
  let panel = 'outline', inspectTimer;
  const PANELS = ['outline', 'props', 'links', 'attach', 'revisions', 'publish'];
  function showPanel(name, focus) {
    panel = name;
    for (const n of PANELS) {
      const t = $('tab-' + n), on = n === name; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; $('panel-' + n).hidden = !on;
    }
    if (focus) $('tab-' + name).focus();
    renderInspector();
  }
  for (const n of PANELS) {
    const tab = $('tab-' + n), label = tab.querySelector('span').textContent;
    tab.title = label; tab.setAttribute('aria-label', label); tab.addEventListener('click', () => showPanel(n));
  }
  document.querySelector('.insp-tabs').addEventListener('keydown', e => {
    const i = PANELS.indexOf(e.target.closest('[data-panel]')?.dataset.panel ?? panel); let k = i;
    if (e.key === 'ArrowRight') k = (i + 1) % PANELS.length; else if (e.key === 'ArrowLeft') k = (i - 1 + PANELS.length) % PANELS.length;
    else if (e.key === 'Home') k = 0; else if (e.key === 'End') k = PANELS.length - 1; else return;
    e.preventDefault(); showPanel(PANELS[k], true);
  });
  const scheduleInspector = () => { clearTimeout(inspectTimer); inspectTimer = setTimeout(renderInspector, 220); };
  const empty = (box, text) => box.replaceChildren(el('p', 'insp-empty', text));
  let inspection = {}, inspectionEpoch = 0, readerEpoch=0;
  const resetInspection = () => {
    inspectionEpoch++; inspection = {};
    const dialog=$('revision-reader');if(dialog.open)dialog.close();
    $('revision-reader-text').textContent='';$('revision-reader-receipt').textContent='';
    $('panel-attach').replaceChildren();$('revisions-view').replaceChildren();
  };
  const inspectError = () => 'Não foi possível consultar esta revisão. Confira a conexão, sincronize se houver conflitos e tente novamente.';
  const bytesLabel = size => size>=1_000_000?(size/1_000_000).toFixed(1)+' MB':size>=1000?(size/1000).toFixed(1)+' kB':size+' B';
  const receiptLabel = r => {
    const stamp=r.date.replace(/T(\d{2})-(\d{2})-(\d{2})/,'T$1:$2:$3')+'Z';
    const date=new Date(stamp);
    const label=Number.isFinite(date.getTime())?date.toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'Data indisponível';
    return r.receipt+' · '+label+' · '+bytesLabel(r.size);
  };
  function inspectionControl(box,kind,label) {
    const state=inspection[kind]??{};
    const b=el('button','btn wide',state.busy?'Consultando…':label);b.type='button';b.disabled=!!state.busy;
    b.dataset.inspect=kind;
    b.addEventListener('click',async()=>{
      const epoch=inspectionEpoch;
      inspection[kind]={...state,busy:true,error:''};renderInspector();
      try { const data=await host.inspect(kind);if(epoch!==inspectionEpoch)return;inspection[kind]={data}; }
      catch { if(epoch!==inspectionEpoch)return;inspection[kind]={error:inspectError()}; }
      if(panel===(kind==='history'?'revisions':'attach')){renderInspector();document.querySelector('[data-inspect="'+kind+'"]')?.focus({preventScroll:true});}
    });
    box.append(b);
    if(state.error){const error=el('p','insp-empty',state.error);error.setAttribute('role','status');box.append(error);}
    return state.data;
  }
  async function downloadAttachment(row,path,button) {
    const epoch=inspectionEpoch;button.disabled=true;const text=button.textContent;button.textContent='Lendo…';
    try {
      const blob=await host.inspect('attachment',{id:row.id,path});
      if(epoch!==inspectionEpoch)return;
      const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=path.split('/').at(-1);document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
    } catch { if(epoch===inspectionEpoch)host.say(inspectError(),'error'); }
    finally {button.disabled=false;button.textContent=text;}
  }
  async function readRevision(row,button) {
    const path=host.current(),epoch=inspectionEpoch,request=++readerEpoch,dialog=$('revision-reader'),text=$('revision-reader-text');
    if(!path||dialog.open)return;
    $('revision-reader-receipt').textContent=receiptLabel(row);text.textContent='Conferindo a revisão cifrada…';
    dialog.showModal();
    try { const value=await host.inspect('note',{id:row.id,path});if(epoch===inspectionEpoch&&request===readerEpoch&&dialog.open)text.textContent=value; }
    catch { if(epoch===inspectionEpoch&&request===readerEpoch&&dialog.open)text.textContent='Nota ausente ou revisão indisponível nesta conexão.'; }
  }
  $('revision-reader').addEventListener('close',()=>{readerEpoch++;$('revision-reader-text').textContent='';$('revision-reader-receipt').textContent='';});
  const linkCache = new Map();
  function linkTargets(p, text) {
    let c = linkCache.get(p);
    if (!c || c.text !== text) { c = {text, targets: B.links(text)}; linkCache.set(p, c); }
    return c.targets;
  }
  function renderInspector() {
    if (!host || !B) return;
    const path = host.current(), text = path ? host.text() : '';
    for (const n of PANELS) $('panel-' + n).hidden = n !== panel;
    const box = $('panel-' + panel);
    if (panel === 'revisions') return renderRevisions();
    if (!path) { if (panel !== 'props') empty(box, 'Abra uma nota para ver este painel.'); else $('props-view').replaceChildren(el('p', 'insp-empty', 'Abra uma nota para ver as propriedades.')); return; }
    if (panel === 'outline') {
      const hs = B.headings(B.parse(text)); box.replaceChildren();
      if (!hs.length) return empty(box, 'Esta nota ainda não tem títulos. Use # ou o comando / para criar um.');
      hs.forEach((h, n) => { const b = el('button', 'outline-item', h.text || '(sem título)'); b.type = 'button'; b.dataset.level = String(Math.min(h.level, 6)); b.addEventListener('click', () => goHeading(n)); box.append(b); });
    } else if (panel === 'props') {
      const m = meta(text), view = $('props-view'); view.replaceChildren();
      const order = ['title', 'description', 'type', 'status', 'publishTarget', 'pubDate', 'updatedDate', 'language', 'topics', 'category', 'author', 'series', 'origin', 'featured'];
      const dl = el('dl', 'kv'); let n = 0;
      for (const k of order) {
        if (m[k] === undefined || m[k] === '' || (Array.isArray(m[k]) && !m[k].length)) continue;
        dl.append(el('dt', '', k), el('dd', '', [].concat(m[k]).join(', '))); n++;
      }
      view.append(n ? dl : el('p', 'insp-empty', 'Sem propriedades. Use Editar propriedades para criar o cabeçalho.'));
      const others = Object.keys(m).filter(k => !order.includes(k)).length;
      if (others) view.append(el('p', 'insp-empty', '+ ' + others + ' propriedade(s) mantida(s) como estão.'));
    } else if (panel === 'links') renderLinks(box, path, text);
    else if (panel === 'attach') {
      const list = B.attachments(text); box.replaceChildren(); box.append(el('h3', '', 'Referências nesta nota'));
      if (!list.length) box.append(el('p', 'insp-empty', 'Nenhum anexo referenciado. Use ![[arquivo]] no Obsidian.'));
      for (const a of list) { const c = el('div', 'card'); c.append(el('span', '', a.name), el('small', '', a.kind+' · referência')); box.append(c); }
      box.append(el('h3', '', 'Arquivos cifrados no Drive'), el('p', '', $('archive-summary').textContent || '—'));
      const inventory=inspectionControl(box,'attachments','Conferir anexos da última revisão');
      if(inventory){
        box.append(el('p','insp-empty',inventory.included?inventory.entries.length+' arquivo(s) verificado(s) · '+inventory.receipt.receipt:'Anexos desativados neste perfil.'));
        const refNames=new Set(list.map(x=>x.name)),entries=[...inventory.entries].sort((a,b)=>Number(refNames.has(b.path)||refNames.has(b.path.split('/').at(-1)))-Number(refNames.has(a.path)||refNames.has(a.path.split('/').at(-1))));
        const limit=inspection.attachments.limit??100;
        for(const file of entries.slice(0,limit)){
          const c=el('div','card');c.append(el('span','',file.path),el('small','',bytesLabel(file.size)));
          const b=el('button','btn wide','Baixar');b.type='button';b.setAttribute('aria-label','Baixar '+file.path);
          b.onclick=()=>downloadAttachment(inventory.receipt,file.path,b);c.append(b);box.append(c);
        }
        if(entries.length>limit){const more=el('button','btn wide','Mostrar mais anexos');more.type='button';more.onclick=()=>{inspection.attachments.limit=limit+100;renderInspector();};box.append(more);}
      }
      box.append(el('p', 'insp-empty', 'Somente leitura da revisão selecionada, sem modificar o cofre. Imagens não são abertas na página.'));
    } else if (panel === 'publish') renderPublish(box, text);
  }
  function renderLinks(box, path, text) {
    box.replaceChildren(); box.append(el('h3', '', 'Links desta nota'));
    const seen = new Set(), outgoing = [];
    for (const l of linkTargets(path, text)) {
      if (l.kind === 'embed' && /\.\w{2,5}$/.test(l.target) && !/\.md$/i.test(l.target)) continue;
      const k = fold(l.target); if (seen.has(k)) continue; seen.add(k); outgoing.push(l);
    }
    if (!outgoing.length) box.append(el('p', 'insp-empty', 'Nenhum link interno. Digite [[ para vincular outra nota.'));
    for (const l of outgoing) {
      const target = resolve(l.target), b = el('button', 'link-item'); b.type = 'button'; b.append(icon('i-link'), el('span', '', l.target));
      if (target) b.addEventListener('click', () => openNote(target)); else { b.disabled = true; b.append(el('span', 'badge', 'ausente')); }
      box.append(b);
    }
    box.append(el('h3', '', 'Citada em'));
    const back = [];
    for (const p of notesList()) {
      if (p === path) continue;
      if (linkTargets(p, host.session().read(p)).some(l => resolve(l.target) === path)) back.push(p);
    }
    if (!back.length) box.append(el('p', 'insp-empty', 'Nenhuma outra nota cita esta.'));
    for (const p of back.slice(0, 40)) { const b = el('button', 'link-item'); b.type = 'button'; b.append(icon('i-file'), el('span', '', baseName(p))); b.addEventListener('click', () => openNote(p)); box.append(b); }
  }
  function renderRevisions() {
    const view = $('revisions-view'); view.replaceChildren(); view.append(el('h3', '', 'Revisões confirmadas nesta sessão'));
    const list = host.receipts();
    if (!list.length) view.append(el('p', 'insp-empty', 'Nenhuma revisão confirmada ainda. A primeira aparece após a próxima sincronização.'));
    for (const r of list) {
      const c = el('div', 'card' + (r.conflicts ? ' warn' : ''));
      c.append(el('span', '', time(r.at) + ' · ' + r.notes + ' notas'), el('small', '', 'perfil ' + r.profile + (r.conflicts ? ' · ' + r.conflicts + ' conflito(s)' : '')));
      view.append(c);
    }
    view.append(el('h3','','Histórico do perfil no Drive'));
    const rows=inspectionControl(view,'history','Consultar histórico cifrado');
    if(rows){
      view.append(el('p','insp-empty',rows.length+' revisão(ões) listada(s). A leitura confirma integridade e manifesto antes de mostrar a nota.'));
      const limit=inspection.history.limit??100;
      for(const row of rows.slice(0,limit)){
        const c=el('div','card');c.append(el('span','',receiptLabel(row)),el('small','',row.head?'Revisão mais recente de uma linhagem':'Revisão anterior'));
        const b=el('button','btn wide','Ler nota nesta revisão');b.type='button';b.disabled=!host.current();b.onclick=()=>readRevision(row,b);c.append(b);view.append(c);
      }
      if(rows.length>limit){const more=el('button','btn wide','Mostrar mais revisões');more.type='button';more.onclick=()=>{inspection.history.limit=limit+100;renderRevisions();};view.append(more);}
    }
  }
  function renderPublish(box, text) {
    const m = meta(text); box.replaceChildren(); box.append(el('h3', '', 'Destino'));
    let dest = null; try { dest = global.ScriniumEditorial.chooseDestination(m); } catch { /* No destination chosen. */ }
    if (!dest) box.append(el('p', 'insp-empty', 'Sem destino de publicação. Escolha um em Propriedades › publishTarget.'));
    else {
      const dl = el('dl', 'kv'); dl.append(el('dt', '', 'Destino'), el('dd', '', dest.label));
      if (dest.home) dl.append(el('dt', '', 'Endereço'), el('dd', '', dest.home));
      dl.append(el('dt', '', 'Repositório'), el('dd', '', dest.repository + (dest.repositoryPrivate ? ' · privado' : '')));
      box.append(dl);
    }
    const dl = el('dl', 'kv');
    for (const k of ['status', 'pubDate', 'publishSlug', 'publishUrl']) if (m[k]) dl.append(el('dt', '', k), el('dd', '', String(m[k])));
    if (dl.childNodes.length) box.append(el('h3', '', 'Estado'), dl);
    const go = el('button', 'btn wide', 'Editar destino e estado'); go.type = 'button';
    go.addEventListener('click', () => { showPanel('props'); if ($('metadata-panel').hidden) $('metadata').click(); });
    box.append(go, el('p', 'insp-empty', 'A publicação em si acontece pelo Obsidian e pelo Enveloppe, com revisão manual. Aqui você só ajusta destino e estado.'));
  }

  // ---- immersive mode ----------------------------------------------------------------------------------------
  function setImmersive(on) {
    if (on) { app.dataset.immersive = 'true'; } else delete app.dataset.immersive;
    $('immersive').setAttribute('aria-pressed', String(on)); $('exit-immersive').hidden = !on; placeSplitters();
    if (on) { closePops(); setPanel('left', false, false); setPanel('right', false, false); }
    else applyLayout();
  }
  document.addEventListener('pointermove', e => { if (app.dataset.immersive && e.clientY < 70) { app.dataset.peek = 'true'; clearTimeout(setImmersive.t); setImmersive.t = setTimeout(() => delete app.dataset.peek, 2200); } });

  // ---- connection pieces move between the unlock screen and the vault menu ---------------------------------------
  function placeConnection(open) {
    if (placeConnection.open === open) return; placeConnection.open = open;
    if (open) { $('vault-conn-slot').append($('connection')); $('inspector-diag-slot').append($('diagnostics')); }
    else { $('connection-slot').append($('connection')); $('diagnostics-slot').append($('diagnostics')); }
  }

  // ---- events from the vault logic ------------------------------------------------------------------------------------
  function afterNote() {
    const path = host.current();
    if (path && path !== lastPath) {
      if (lastPath !== undefined) atHome = false;
      if (!tabs.includes(path)) { tabs.push(path); if (tabs.length > 8) tabs.shift(); }
      if (!atHome) recents = [path, ...recents.filter(p => p !== path)].slice(0, 9);
      openFolderChain(path); lastPath = path;
      $('page').scrollTop = 0;
    }
    showDoc(); syncEditor(); renderNav(); renderTabs(); scheduleInspector(); editorFit();
  }
  function on(type, detail) {
    if (!host) return;
    switch (type) {
      case 'status': updateChip(); break;
      case 'state': {
        const open = host.unlocked(); app.dataset.state = open ? 'open' : 'locked'; placeConnection(open);
        $('vault-title').textContent = host.vault() ?? 'Cofre'; $('vault-label').title = host.vault() ?? '';
        if (open && !app.dataset.init) { app.dataset.init = '1'; applyLayout(); showDoc(); }
        updateChip();
        break;
      }
      case 'notes': dirty(); ensureHashes(); renderNav(); renderTabs(); if (atHome && host.unlocked()) showDoc(); if ($('note-filter').value) runSearch(); break;
      case 'note': dirty(); afterNote(); break;
      case 'text': syncEditor(); scheduleInspector(); break;
      case 'mode': {
        if (detail.mode !== lastMode) {
          lastMode = detail.mode; syncEditor(); editorFit();
          const pane = detail.mode === 'visual' ? $('visual') : detail.mode === 'read' ? $('note-preview') : edit;
          pane.classList.remove('enter'); void pane.offsetWidth; pane.classList.add('enter');
          scheduleInspector();
        }
        break;
      }
      case 'focus': {
        if (host.mode() !== 'visual' || !host.current()) break;
        syncEditor();
        const body = B.parse(host.text()).blocks.filter(b => b.type !== 'meta' && b.raw.trim());
        if (!body.length || !wide()) editor.focus();
        break;
      }
      case 'say': onSay(detail.kind); break;
      case 'reset':
        resetInspection();
        atHome = true; homeFolder = null; $('home').replaceChildren(); tabs = []; recents = []; lastPath = undefined; editorPath = undefined; titleFor = undefined; hashes.clear(); searchCache.clear(); linkCache.clear(); expanded.clear();
        navKey = ''; lastChip = undefined; announced = undefined; wasDraft = false; lastMode = undefined;
        editor?.load(''); renderNav(true); $('tree').replaceChildren(); showDoc(); $('doc-tabs').replaceChildren();
        $('note-filter').value = ''; $('search-results').hidden = true; $('nav-lists').hidden = false;
        break;
      default: break;
    }
  }

  // ---- attach ------------------------------------------------------------------------------------------------------------
  function attach(h) {
    host = h;
    app.append($('vault-menu'), liveRegion);
    editor = global.ScriniumVisual.create({
      root: $('visual'), scroller: $('page'), overlays: $('overlays'), quickbar: $('quickbar'),
      host: {setText: (t, g) => host.setText(t, g), undo: () => host.undo(), redo: () => host.redo(), busy: () => host.busy()},
      resolve, open: p => openNote(p),
      missing: t => host.say('A nota “' + t + '” ainda não existe. Crie-a pelo botão + da navegação.', 'info'),
      suggest: q => {
        const all = notesList().filter(p => !isConflict(p)), counts = new Map();
        for (const p of all) counts.set(baseName(p), (counts.get(baseName(p)) ?? 0) + 1);
        return all.filter(p => !q || fold(baseName(p)).includes(q))
          .sort((a, b) => (fold(baseName(b)).startsWith(q) ? 1 : 0) - (fold(baseName(a)).startsWith(q) ? 1 : 0) || byName(baseName(a), baseName(b)))
          .map(p => ({name: counts.get(baseName(p)) > 1 ? p.replace(/\.md$/i, '') : baseName(p), folder: dirName(p)}));
      },
      openProperties: () => { setPanel('right', true); showPanel('props'); },
      destination: key => { try { return global.ScriniumEditorial.chooseDestination({publishTarget: key}).label; } catch { return key; } },
      onChange: () => scheduleInspector(),
      onQuickbar: on => { app.dataset.quickbar = on ? 'true' : 'false'; }
    });
    $('vault-title').textContent = host.vault() ?? 'Cofre';
    $('sync-now').addEventListener('click', () => { host.syncNow(); closePops(); });
    $('sync-renew').addEventListener('click', () => { host.renew(); closePops(); });
    $('sync-conflicts').addEventListener('click', () => { closePops(); setPanel('left', true); $('sec-conflicts').scrollIntoView({block: 'nearest'}); $('list-conflicts').querySelector('.node')?.focus(); });
    $('google-status').addEventListener('click', e => e.currentTarget.classList.add('quiet'));
    on('state'); afterNote();
  }

  // ---- static wiring (runs before the vault logic exists) ---------------------------------------------------------------------
  setTheme(root.dataset.theme); setDensity(root.dataset.density);
  buildSplitters(); applyLayout();
  wideQuery.addEventListener?.('change', applyLayout);
  $('quick-open').addEventListener('click', openSearch);
  $('dock-search').addEventListener('click', openSearch);
  $('dock-home').addEventListener('click', goHome);
  $('dock-new').addEventListener('click', () => { setPanel('left', true); $('new-note').open = true; });
  $('create-note').addEventListener('click', () => { atHome = false; });
  $('toggle-left').addEventListener('click', () => setPanel('left', !isOpen('left')));
  $('toggle-right').addEventListener('click', () => setPanel('right', !isOpen('right')));
  $('scrim').addEventListener('click', () => { setPanel('left', false, false); setPanel('right', false, false); });
  popover($('sync-chip'), $('sync-pop'), () => host && fillSyncPop());
  popover($('appearance-btn'), $('appearance'));
  popover($('vault-switch'), $('vault-menu'));
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.addEventListener('click', () => setTheme(b.dataset.themeChoice));
  for (const b of document.querySelectorAll('[data-density-choice]')) b.addEventListener('click', () => setDensity(b.dataset.densityChoice));
  let shortcutReturn=null;
  function showShortcuts(from){
    if($('shortcuts').open)return;
    shortcutReturn=from;closePops();$('shortcuts').showModal();
  }
  $('show-shortcuts').addEventListener('click',()=>showShortcuts($('appearance-btn')));
  $('shortcuts').addEventListener('close',()=>{shortcutReturn?.focus({preventScroll:true});shortcutReturn=null;});
  $('immersive').addEventListener('click', () => setImmersive(!app.dataset.immersive));
  $('exit-immersive').addEventListener('click', () => setImmersive(false));
  $('new-note').addEventListener('toggle', () => { if ($('new-note').open) $('note-title').focus(); });
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape' && app.dataset.immersive && !e.defaultPrevented && !document.querySelector('dialog[open]')) { setImmersive(false); return; }
    if(e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]'))return;
    if(e.key==='?'&&!mod&&!e.altKey&&!e.target.closest('input,textarea,select,[contenteditable=true]')){e.preventDefault();showShortcuts(document.activeElement);return;}
    if(e.key==='Tab'&&!wide()&&(isOpen('left')||isOpen('right'))&&!pops.some(p=>!p.pop.hidden)){
      const side=isOpen('right')?'right':'left',drawer=$(side==='right'?'inspector':'sidebar'),toggle=$(side==='right'?'toggle-right':'toggle-left');
      const stops=[toggle,...[...drawer.querySelectorAll('button,input,select,textarea,summary,[tabindex]')].filter(n=>n.tabIndex>=0&&!n.disabled&&!n.closest('[hidden],[inert]')&&n.getClientRects().length)];
      const at=stops.indexOf(document.activeElement);
      if(at<0||(e.shiftKey?at===0:at===stops.length-1)){e.preventDefault();stops[e.shiftKey?stops.length-1:0]?.focus();return;}
    }
    if(e.key==='Escape'&&!wide()&&(isOpen('left')||isOpen('right'))){e.preventDefault();setPanel(isOpen('right')?'right':'left',false,false);return;}
    if (!host || !host.unlocked()) return;
    if (mod && !e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openSearch(); }
    else if (mod && e.key === '\\') { e.preventDefault(); const side = e.shiftKey ? 'right' : 'left'; setPanel(side, !isOpen(side)); }
    else if (mod && e.key === '.') { e.preventDefault(); setImmersive(!app.dataset.immersive); }
    else if (mod && e.altKey && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); host.setMode(['visual', 'source', 'read'][+e.key - 1]); }
  });
  // Virtual keyboard: keep the quick bar above it and the caret in view.
  if (global.visualViewport) {
    const kb = () => {
      const vv = global.visualViewport, h = Math.max(0, global.innerHeight - vv.height - vv.offsetTop);
      app.style.setProperty('--kb', Math.round(h) + 'px'); if (editor?.isActive()) editor.reveal();
    };
    global.visualViewport.addEventListener('resize', kb); global.visualViewport.addEventListener('scroll', kb);
  }

  global.ScriniumScriptorium = {attach, on, read, version: '0.6.0'};
})(typeof globalThis !== 'undefined' ? globalThis : window);
