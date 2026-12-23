// Scrinium Scriptorium · visual block editor.
// Markdown stays canonical: the document is a lossless block list (blocks.js). Inactive blocks are drawn as
// HTML; the block under the caret is its own Markdown, so nothing the visual layer cannot show is ever lost.
// Every change goes through host.setText(), the same path as typing in the Markdown pane (history, autosave).
(function (global) {
  'use strict';
  const B = global.ScriniumBlocks;
  const SVG = 'http://www.w3.org/2000/svg';
  const COMMANDS = [
    {id: 'p', label: 'Texto', hint: 'Parágrafo', keys: 'texto paragrafo p'},
    {id: 'h1', label: 'Título 1', hint: '#', keys: 'titulo h1 cabecalho'},
    {id: 'h2', label: 'Título 2', hint: '##', keys: 'titulo h2 cabecalho'},
    {id: 'h3', label: 'Título 3', hint: '###', keys: 'titulo h3 cabecalho'},
    {id: 'ul', label: 'Lista', hint: '-', keys: 'lista marcadores bullet'},
    {id: 'ol', label: 'Lista numerada', hint: '1.', keys: 'lista numerada ordenada'},
    {id: 'task', label: 'Tarefas', hint: '[ ]', keys: 'tarefa tarefas checklist todo'},
    {id: 'quote', label: 'Citação', hint: '>', keys: 'citacao quote'},
    {id: 'callout', label: 'Chamada', hint: '[!]', keys: 'chamada callout aviso nota'},
    {id: 'code', label: 'Código', hint: '```', keys: 'codigo code bloco'},
    {id: 'table', label: 'Tabela', hint: '| |', keys: 'tabela table'},
    {id: 'hr', label: 'Divisor', hint: '---', keys: 'divisor linha hr'},
    {id: 'wiki', label: 'Link interno', hint: '[[ ]]', keys: 'link interno wiki nota'}
  ];
  const PREFIX_KINDS = new Set(['h1', 'h2', 'h3', 'ul', 'ol', 'task', 'quote']);
  const FORMATS = {bold: ['**', '**'], italic: ['*', '*'], strike: ['~~', '~~'], mark: ['==', '=='], code: ['`', '`'], wiki: ['[[', ']]']};
  const TYPE_LABEL = {paragraph: 'texto', heading: 'título', list: 'lista', quote: 'citação', callout: 'chamada', code: 'código', table: 'tabela', hr: 'divisor', meta: 'propriedades'};
  const LINE_PREFIX = /^(?:#{1,6}[ \t]+|[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|[ \t]*\d{1,9}[.)][ \t]+|(?:>[ \t]?)+)/;
  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const coarse = () => global.matchMedia?.('(pointer: coarse)').matches || global.innerWidth < 720;

  function svgIcon(id) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS(SVG, 'use'); u.setAttribute('href', '#' + id);
    s.append(u); return s;
  }

  // Caret geometry for a textarea: a hidden mirror with the same text metrics.
  function caretRect(ta, pos) {
    const cs = getComputedStyle(ta), m = document.createElement('div');
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'tabSize']) m.style[p] = cs[p];
    m.style.position = 'absolute'; m.style.visibility = 'hidden'; m.style.top = '0'; m.style.left = '0';
    m.style.whiteSpace = cs.whiteSpace === 'pre' ? 'pre' : 'pre-wrap'; m.style.overflowWrap = 'anywhere';
    m.style.width = ta.getBoundingClientRect().width + 'px';
    m.textContent = ta.value.slice(0, pos);
    const s = document.createElement('span'); s.textContent = ta.value.slice(pos) || '.'; m.append(s);
    document.body.append(m);
    const box = ta.getBoundingClientRect();
    const h = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const out = {x: box.left + s.offsetLeft - ta.scrollLeft, y: box.top + s.offsetTop - ta.scrollTop, h};
    m.remove();
    return out;
  }

  function create(opts) {
    const {root, scroller, overlays, quickbar, host} = opts;
    let doc = {lead: '', blocks: []}, eol = '\n', rows = [], active = -1, ta = null, menu = null, floating = null;
    let lastEnter = 0, downType = 'mouse', suppressBlur = false, dragging = false, outlineTimer = 0;

    const ctx = () => ({
      doc: document, resolve: opts.resolve,
      meta: block => metaStrip(block)
    });
    const lineHeightOf = el => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5;
    const hasBlank = sep => /\n[ \t]*\r?\n/.test(sep);
    const fixSep = sep => hasBlank(sep) ? sep : eol + eol;
    const text = () => B.serialize(doc);
    function push(group = true) { host.setText(text(), group); changed(); }
    function changed() {
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(() => opts.onChange?.(doc), 250);
    }

    // ---- rendering -----------------------------------------------------------
    function metaStrip(block) {
      const wrap = document.createElement('div'); wrap.className = 'meta-strip';
      let meta = {};
      try { meta = global.ScriniumEditorial?.readMetadata?.(block.raw + '\n').meta ?? {}; } catch { /* Raw YAML stays editable. */ }
      const chip = (label, gold) => { const c = document.createElement('span'); c.className = 'chip' + (gold ? ' gold' : ''); c.textContent = label; wrap.append(c); };
      if (meta.publishTarget) chip(opts.destination?.(meta.publishTarget) ?? String(meta.publishTarget), true);
      for (const k of ['type', 'status', 'pubDate', 'language']) if (meta[k]) chip(String(meta[k]));
      if (Array.isArray(meta.topics)) for (const t of meta.topics.slice(0, 4)) chip(String(t));
      if (!wrap.childNodes.length) chip('Propriedades');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = 'Editar propriedades';
      b.addEventListener('click', e => { e.stopPropagation(); opts.openProperties?.(); });
      wrap.append(b);
      return wrap;
    }

    function renderBody(i) {
      const b = doc.blocks[i], body = rows[i].querySelector('.block-body');
      let node;
      if (!b.raw.trim() && b.type !== 'meta') { node = document.createElement('p'); node.className = 'empty'; }
      else node = B.renderBlock(b, ctx());
      body.replaceChildren(node);
      rows[i].dataset.type = b.type; rows[i].dataset.level = b.level ?? '';
      rows[i].classList.remove('active');
    }

    function buildRow(i) {
      const row = document.createElement('div'); row.className = 'block'; row.dataset.i = i;
      const gutter = document.createElement('div'); gutter.className = 'block-gutter';
      const grip = document.createElement('button'); grip.type = 'button'; grip.className = 'gbtn grip';
      grip.setAttribute('aria-label', 'Bloco: arrastar ou abrir menu'); grip.setAttribute('aria-haspopup', 'menu');
      grip.append(svgIcon('i-grip'));
      bindGrip(grip, row);
      gutter.append(grip);
      const body = document.createElement('div'); body.className = 'block-body';
      row.append(gutter, body);
      return row;
    }

    function renderAll() {
      rows = doc.blocks.map((_, i) => buildRow(i));
      root.replaceChildren(...rows);
      doc.blocks.forEach((_, i) => renderBody(i));
      active = -1; ta = null;
      closeMenu(); hideFloating(); setQuickbar(false);
    }

    // ---- activation -----------------------------------------------------------
    function activate(i, caret = 'end') {
      if (host.busy() || i < 0 || i >= doc.blocks.length) return;
      if (active === i && ta) { place(caret); return; }
      if (active !== -1) deactivate();
      i = Math.min(i, doc.blocks.length - 1);
      active = i;
      const b = doc.blocks[i], row = rows[i];
      ta = document.createElement('textarea'); ta.className = 'block-input'; ta.rows = 1;
      ta.value = b.raw.replace(/\r\n/g, '\n');
      ta.setAttribute('aria-label', 'Editar bloco ' + (i + 1) + ' · ' + (TYPE_LABEL[b.type] ?? 'texto'));
      ta.setAttribute('aria-autocomplete', 'list'); ta.setAttribute('autocapitalize', 'sentences');
      if (b.type === 'paragraph') ta.placeholder = 'Escreva, ou digite / para inserir um bloco';
      const body = row.querySelector('.block-body'); body.replaceChildren(ta);
      row.classList.add('active');
      wire(ta);
      fit();
      ta.focus({preventScroll: true});
      place(caret);
      reveal();
      setQuickbar(true);
    }
    function place(caret) {
      const n = ta.value.length;
      const c = caret === 'start' ? 0 : caret === 'end' ? n : Math.max(0, Math.min(n, caret));
      ta.setSelectionRange(c, c);
    }
    function reveal() {
      if (!ta || !scroller) return;
      const pos = caretRect(ta, ta.selectionEnd), box = scroller.getBoundingClientRect();
      const vv = global.visualViewport, bottomLimit = Math.min(box.bottom, vv ? vv.offsetTop + vv.height : box.bottom) - (coarse() ? 56 : 24);
      if (pos.y + pos.h > bottomLimit) scroller.scrollTop += pos.y + pos.h - bottomLimit + 24;
      else if (pos.y < box.top + 12) scroller.scrollTop -= box.top + 12 - pos.y;
    }
    function fit() { if (!ta) return; ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }

    function deactivate() {
      if (active === -1) return;
      const i = active, row = rows[i]; ta = null; active = -1;
      closeMenu(); hideFloating(); setQuickbar(false);
      const b = doc.blocks[i]; if (!b) return;
      const before = text();
      const empty = !b.raw.trim() && b.type === 'paragraph';
      if (empty && doc.blocks.length > 1) {
        if (i === doc.blocks.length - 1) doc.blocks[i - 1].sep = b.sep;
        doc.blocks.splice(i, 1);
        renderAll();
      } else {
        const next = B.reparse(b.raw, b.sep);
        if (next.length !== 1 || next[0].type !== b.type || next[0].raw !== b.raw || next[0].sep !== b.sep) {
          doc.blocks.splice(i, 1, ...next);
          if (next.length !== 1) renderAll(); else { row.dataset.i = i; renderBody(i); }
        } else { doc.blocks[i] = Object.assign(b, next[0]); renderBody(i); }
      }
      if (text() !== before) push(false);
    }

    root.addEventListener('focusout', e => {
      if (suppressBlur || dragging) return;
      const to = e.relatedTarget;
      if (to && (root.contains(to) || overlays.contains(to) || quickbar?.contains(to))) return;
      setTimeout(() => { if (active !== -1 && document.activeElement !== ta && !menu) deactivate(); }, 0);
    });

    function caretFromPoint(x, y, i) {
      let node, off;
      if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); node = p?.offsetNode; off = p?.offset; }
      else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); node = r?.startContainer; off = r?.startOffset; }
      if (!node || node.nodeType !== 3 || !rows[i].contains(node)) return 'end';
      const idx = doc.blocks[i].raw.replace(/\r\n/g, '\n').indexOf(node.data);
      return idx >= 0 ? idx + off : 'end';
    }
    const interactive = t => t.closest('a, input, .attachment, button, summary, select');
    root.addEventListener('pointerdown', e => {
      downType = e.pointerType; if (e.pointerType === 'touch' || e.button !== 0) return;
      const body = e.target.closest('.block-body'); if (!body || interactive(e.target)) return;
      const i = rows.indexOf(body.parentElement); if (i < 0 || i === active) return;
      e.preventDefault();
      const caret = caretFromPoint(e.clientX, e.clientY, i);
      suppressBlur = true; activate(i, caret); suppressBlur = false;
    });
    root.addEventListener('click', e => {
      const link = e.target.closest('a.wikilink');
      if (link) {
        e.preventDefault();
        if (link.dataset.note) opts.open?.(link.dataset.note); else opts.missing?.(link.dataset.target);
        return;
      }
      const box = e.target.closest('input[type=checkbox][data-line]');
      if (box) { const i = rows.indexOf(box.closest('.block')); if (i >= 0) toggleTask(i, +box.dataset.line); e.preventDefault(); return; }
      if (downType !== 'touch') return;
      const body = e.target.closest('.block-body'); if (!body || interactive(e.target)) return;
      const i = rows.indexOf(body.parentElement); if (i < 0 || i === active) return;
      activate(i, caretFromPoint(e.clientX, e.clientY, i));
    });
    root.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.type !== 'checkbox') return;
      e.target.click();
    });

    function toggleTask(i, line) {
      const b = doc.blocks[i], raw = B.toggleTask(b.raw, line);
      if (raw === b.raw) return;
      b.raw = raw; renderBody(i); push(false);
    }

    // ---- textarea wiring ------------------------------------------------------
    function wire(t) {
      t.addEventListener('input', () => onInput());
      t.addEventListener('keydown', onKey);
      t.addEventListener('beforeinput', e => {
        if ((e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') && performance.now() - lastEnter > 80 && !e.isComposing) {
          if (structuralEnter()) e.preventDefault();
        }
      });
      t.addEventListener('select', updateFloating);
      t.addEventListener('pointerup', () => setTimeout(updateFloating, 0));
      t.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.shiftKey) updateFloating(); });
      t.addEventListener('focus', () => setQuickbar(true));
    }

    function currentType() { return B.parse(ta.value).blocks[0]?.type ?? 'paragraph'; }
    function sync() {
      const b = doc.blocks[active], v = ta.value;
      const crlf = b.raw.includes('\r\n') || (eol === '\r\n' && !b.raw.includes('\n'));
      b.raw = crlf ? v.replace(/\n/g, '\r\n') : v;
      const first = B.parse(b.raw).blocks[0];
      const type = first?.type ?? 'paragraph', level = first?.level ?? '';
      const row = rows[active];
      if (row.dataset.type !== type) { row.dataset.type = type; ta.placeholder = type === 'paragraph' ? 'Escreva, ou digite / para inserir um bloco' : ''; }
      row.dataset.level = level;
      b.type = type; if (first) { b.level = first.level; b.lang = first.lang; b.kind = first.kind; b.setext = first.setext; }
      ta.setAttribute('aria-label', 'Editar bloco ' + (active + 1) + ' · ' + (TYPE_LABEL[type] ?? 'texto'));
    }
    // Typing coalesces into one undo step; programmatic edits (formatting, commands, suggestions) are their own steps.
    function commit(group) { sync(); fit(); push(group); reveal(); detectTriggers(); updateFloating(); }
    function onInput() { commit(true); }
    function setValue(value, start, end = start) {
      ta.value = value; ta.setSelectionRange(start, end); commit(false);
    }
    function insertAt(snippet, caretOffset = snippet.length) {
      const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
      setValue(v.slice(0, s) + snippet + v.slice(e), s + caretOffset);
    }

    // ---- keyboard --------------------------------------------------------------
    function onKey(e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (menu && menuKey(e)) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && !e.altKey) {
        if (k === 'z' || k === 'y') { e.preventDefault(); if (k === 'y' || e.shiftKey) host.redo(); else host.undo(); return; }
        if (k === 'b') { e.preventDefault(); format('bold'); return; }
        if (k === 'i') { e.preventDefault(); format('italic'); return; }
        if (k === 'k') { e.preventDefault(); format('wiki'); return; }
        if (k === 'e') { e.preventDefault(); format('code'); return; }
        if (e.key === 'Enter') { e.preventDefault(); exitBlock(); return; }
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault(); moveBlock(active, active + (e.key === 'ArrowUp' ? -1 : 1), true); return;
      }
      if (e.key === 'Escape') { e.preventDefault(); const i = active; deactivate(); rows[i]?.querySelector('.grip')?.focus(); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { lastEnter = performance.now(); if (structuralEnter()) e.preventDefault(); return; }
      if (e.key === 'Tab' && !e.altKey && !mod && currentType() === 'list') { e.preventDefault(); indent(e.shiftKey); return; }
      if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0 && active > 0) { if (backspaceAtStart()) e.preventDefault(); return; }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !mod) {
        const v = ta.value, s = ta.selectionStart;
        const single = ta.scrollHeight < lineHeightOf(ta) * 1.9;
        if (e.key === 'ArrowUp' && ta.selectionEnd === s && (s === 0 || (single && v.lastIndexOf('\n', s - 1) < 0))) {
          if (active > 0) { e.preventDefault(); activate(active - 1, 'end'); }
        } else if (e.key === 'ArrowDown' && ta.selectionEnd === s && (s === v.length || (single && v.indexOf('\n', s) < 0))) {
          if (active < doc.blocks.length - 1) { e.preventDefault(); activate(active + 1, 'start'); }
        }
      }
    }

    function indent(back) {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const ls = v.lastIndexOf('\n', s - 1) + 1; let le = v.indexOf('\n', e); if (le < 0) le = v.length;
      const lines = v.slice(ls, le).split('\n').map(l => back ? l.replace(/^(\t| {1,4})/, '') : '\t' + l);
      const out = lines.join('\n'), delta = out.length - (le - ls);
      setValue(v.slice(0, ls) + out + v.slice(le), Math.max(ls, s + (back ? Math.min(0, delta) : 1)), e + delta);
    }

    // Enter: a new block, except where the block itself continues (lists, quotes, code, tables, front matter).
    function structuralEnter() {
      const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd, type = currentType();
      if (type === 'code' || type === 'meta') return false;
      const ls = v.lastIndexOf('\n', s - 1) + 1; let le = v.indexOf('\n', en); if (le < 0) le = v.length;
      const line = v.slice(ls, le);
      if (type === 'table') {
        const cols = Math.max(1, (v.split('\n')[0].match(/(?<!\\)\|/g) ?? []).length - 1);
        const row = '|' + '  |'.repeat(cols), at = le;
        setValue(v.slice(0, at) + '\n' + row + v.slice(at), at + 3);
        return true;
      }
      if (type === 'list' || type === 'quote' || type === 'callout') {
        const item = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(line);
        const quote = /^((?:>[ \t]?)+)/.exec(line);
        const lead = item ? item[0] : quote ? quote[0] : '';
        const content = line.slice(lead.length);
        if (s === en && !content.trim() && (item || quote)) {
          // An empty item or quote line ends the block.
          const rest = (v.slice(0, ls > 0 ? ls - 1 : 0) + v.slice(le)).replace(/\s+$/, '');
          if (!rest.trim()) { setValue('', 0); return true; }
          ta.value = rest; ta.setSelectionRange(rest.length, rest.length);
          sync(); push(false); exitBlock(); return true;
        }
        let next = '';
        if (item) {
          const num = /\d/.test(item[2][0]) ? String(parseInt(item[2], 10) + 1) + item[2].slice(-1) : item[2];
          next = item[1] + num + item[3] + (item[4] ? '[ ] ' : '');
        } else if (quote) next = quote[1];
        else return false;
        const at = s, tail = v.slice(en);
        setValue(v.slice(0, at) + '\n' + next + tail, at + 1 + next.length);
        return true;
      }
      // Paragraph, heading, rule: split at the caret.
      const left = v.slice(0, s), right = v.slice(en);
      splitBlock(active, left, right);
      return true;
    }

    function splitBlock(i, left, right) {
      const b = doc.blocks[i], crlf = eol === '\r\n';
      const conv = t => crlf ? t.replace(/\n/g, '\r\n') : t;
      const sep = b.sep, own = fixSep(sep);
      const fresh = {type: 'paragraph', raw: conv(right), sep};
      b.raw = conv(left); b.sep = own;
      const l = B.reparse(b.raw, b.sep), r = B.reparse(fresh.raw, fresh.sep);
      suppressBlur = true;
      ta = null; active = -1;
      doc.blocks.splice(i, 1, ...l, ...r);
      renderAll();
      push(false);
      activate(i + l.length, 'start');
      suppressBlur = false;
    }

    function exitBlock() {
      const i = active; if (i < 0) return;
      const b = doc.blocks[i], sep = b.sep;
      b.sep = fixSep(sep);
      suppressBlur = true;
      doc.blocks.splice(i + 1, 0, {type: 'paragraph', raw: '', sep});
      ta = null; active = -1;
      renderAll(); push(false); activate(i + 1, 'start');
      suppressBlur = false;
    }

    function backspaceAtStart() {
      const i = active, b = doc.blocks[i], prev = doc.blocks[i - 1];
      if (!b.raw.length) {
        if (i === doc.blocks.length - 1) prev.sep = b.sep;
        suppressBlur = true; ta = null; active = -1;
        doc.blocks.splice(i, 1); renderAll(); push(false); activate(i - 1, 'end'); suppressBlur = false;
        return true;
      }
      if (prev.type === 'paragraph' && b.type === 'paragraph' && prev.raw.length) {
        const at = prev.raw.replace(/\r\n/g, '\n').length, merged = prev.raw + b.raw;
        suppressBlur = true; ta = null; active = -1;
        prev.sep = b.sep; prev.raw = merged;
        doc.blocks.splice(i, 1); renderAll(); push(false); activate(i - 1, at); suppressBlur = false;
        return true;
      }
      return false;
    }

    // ---- formatting -------------------------------------------------------------
    function format(kind) {
      if (!ta) return;
      const [l, r] = FORMATS[kind];
      const out = B.wrapSelection(ta.value, ta.selectionStart, ta.selectionEnd, l, r);
      ta.value = out.value; ta.setSelectionRange(out.start, out.end); commit(false);
      ta.focus({preventScroll: true});
    }
    function linePrefix(kind) {
      if (!ta) return;
      const v = ta.value, s = ta.selectionStart, out = B.setLinePrefix(v, s, kind);
      ta.value = out.value; ta.setSelectionRange(out.caret, out.caret); commit(false);
    }
    const actions = {
      bold: () => format('bold'), italic: () => format('italic'), strike: () => format('strike'), mark: () => format('mark'),
      code: () => format('code'), wiki: () => format('wiki'),
      ul: () => linePrefix('ul'), task: () => linePrefix('task'), quote: () => linePrefix('quote'), h2: () => linePrefix('h2'),
      slash: () => { if (!ta) return; const s = ta.selectionStart, v = ta.value; const lead = s > 0 && v[s - 1] !== '\n' ? '\n' : ''; insertAt(lead + '/'); },
      undo: () => host.undo(), redo: () => host.redo(),
      done: () => { const i = active; deactivate(); rows[i]?.querySelector('.grip')?.focus({preventScroll: true}); }
    };

    // Floating toolbar over a selection.
    function updateFloating() {
      if (!ta || ta.selectionStart === ta.selectionEnd || menu || coarse()) { hideFloating(); return; }
      if (!floating) {
        floating = document.createElement('div'); floating.className = 'floating'; floating.setAttribute('role', 'toolbar'); floating.setAttribute('aria-label', 'Formatação');
        const defs = [['bold', 'B', 'Negrito (Ctrl+B)'], ['italic', 'I', 'Itálico (Ctrl+I)'], ['strike', 'S', 'Tachado'], ['mark', '==', 'Destaque'], ['code', '‹›', 'Código (Ctrl+E)'], ['wiki', '[[ ]]', 'Link interno (Ctrl+K)']];
        for (const [id, label, title] of defs) {
          const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
          if (id === 'italic') b.style.fontStyle = 'italic';
          b.addEventListener('pointerdown', ev => ev.preventDefault());
          b.addEventListener('click', () => actions[id]());
          floating.append(b);
        }
        overlays.append(floating);
      }
      const pos = caretRect(ta, ta.selectionStart), w = floating.offsetWidth || 200;
      floating.style.left = Math.max(8, Math.min(global.innerWidth - w - 8, pos.x - 8)) + 'px';
      floating.style.top = Math.max(8, pos.y - 46) + 'px';
    }
    function hideFloating() { floating?.remove(); floating = null; }

    // Quick bar above the virtual keyboard (touch).
    function buildQuickbar() {
      if (!quickbar || quickbar.childElementCount) return;
      const defs = [['bold', 'B', 'Negrito'], ['italic', 'I', 'Itálico'], ['code', '‹›', 'Código'], ['wiki', '[[ ]]', 'Link interno'], '|',
        ['ul', '•', 'Lista'], ['task', '☐', 'Tarefas'], ['quote', '❝', 'Citação'], ['h2', 'H', 'Título'], ['slash', '/', 'Inserir bloco'], '|',
        ['undo', '↶', 'Desfazer'], ['redo', '↷', 'Refazer'], ['done', 'Fechar', 'Concluir bloco']];
      for (const d of defs) {
        if (d === '|') { const s = document.createElement('span'); s.className = 'sep'; quickbar.append(s); continue; }
        const b = document.createElement('button'); b.type = 'button'; b.textContent = d[1]; b.setAttribute('aria-label', d[2]); b.title = d[2];
        b.addEventListener('pointerdown', ev => ev.preventDefault());
        b.addEventListener('click', () => actions[d[0]]());
        quickbar.append(b);
      }
    }
    function setQuickbar(on) {
      if (!quickbar) return;
      const show = on && coarse();
      if (show) buildQuickbar();
      quickbar.hidden = !show;
      opts.onQuickbar?.(show);
    }

    // ---- menus: "/" commands, internal-link suggestions, block menu ---------------
    function closeMenu() { if (menu) { menu.el.remove(); const t = menu.ta; menu = null; t?.removeAttribute('aria-activedescendant'); t?.setAttribute('aria-expanded', 'false'); } }
    function openMenu(kind, items, at, pick, owner, role = 'listbox') {
      closeMenu();
      const el = document.createElement('div'); el.className = kind === 'block' ? 'block-menu' : 'slash'; el.setAttribute('role', role);
      el.setAttribute('aria-label', kind === 'wiki' ? 'Sugestões de notas' : kind === 'block' ? 'Menu do bloco' : 'Inserir bloco');
      el.id = 'scr-menu';
      menu = {el, kind, items, index: 0, pick, ta: owner, at};
      overlays.append(el);
      paintMenu();
      owner?.setAttribute('aria-expanded', 'true'); owner?.setAttribute('aria-controls', 'scr-menu');
      placeMenu();
    }
    function paintMenu() {
      const m = menu; m.el.replaceChildren();
      if (!m.items.length) { const n = document.createElement('div'); n.className = 'none'; n.textContent = m.kind === 'wiki' ? 'Nenhuma nota com esse nome' : 'Nenhum comando'; m.el.append(n); return; }
      m.items.forEach((it, idx) => {
        if (it.separator) { m.el.append(document.createElement('hr')); return; }
        const o = document.createElement(m.kind === 'block' ? 'button' : 'div');
        o.id = 'scr-opt-' + idx; o.setAttribute('role', m.kind === 'block' ? 'menuitem' : 'option'); o.setAttribute('aria-selected', String(idx === m.index));
        if (m.kind === 'block') o.type = 'button';
        const label = document.createElement('span'); label.textContent = it.label; o.append(label);
        if (it.hint) { const h = document.createElement('small'); h.textContent = it.hint; o.append(h); }
        o.addEventListener('pointerdown', ev => ev.preventDefault());
        o.addEventListener('click', () => { const p = m.pick; closeMenu(); p(it); });
        m.el.append(o);
      });
      if (m.ta) m.ta.setAttribute('aria-activedescendant', 'scr-opt-' + m.index);
    }
    function placeMenu() {
      const {el, at} = menu, w = el.offsetWidth, h = el.offsetHeight, vw = global.innerWidth, vh = global.visualViewport?.height ?? global.innerHeight;
      let top = at.y + at.h + 4; if (top + h > vh - 8) top = Math.max(8, at.y - h - 4);
      el.style.left = Math.max(8, Math.min(vw - w - 8, at.x)) + 'px'; el.style.top = top + 'px';
    }
    function menuKey(e) {
      const sel = menu.items.filter(i => !i.separator);
      if (e.key === 'Escape') { e.preventDefault(); const t = menu.ta, g = menu.kind === 'block'; closeMenu(); if (g) focusRow(); else t?.focus(); return true; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!sel.length) return true;
        let idx = menu.index; do { idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + menu.items.length) % menu.items.length; } while (menu.items[idx].separator);
        menu.index = idx; paintMenu(); menu.el.querySelector('[aria-selected="true"]')?.scrollIntoView({block: 'nearest'}); return true;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && sel.length) { e.preventDefault(); const it = menu.items[menu.index], p = menu.pick; closeMenu(); p(it); return true; }
      return false;
    }
    function focusRow() { rows[Math.max(0, Math.min(rows.length - 1, menuRow))]?.querySelector('.grip')?.focus({preventScroll: true}); }
    let menuRow = 0;

    // Detects "/word" at a line start and "[[partial" before the caret.
    function detectTriggers() {
      if (!ta) return;
      const v = ta.value, s = ta.selectionStart;
      const ls = v.lastIndexOf('\n', s - 1) + 1, before = v.slice(ls, s);
      const slash = /^\/([^\s/]*)$/.exec(before);
      if (slash && currentType() !== 'code' && currentType() !== 'meta') {
        const q = fold(slash[1]);
        const items = COMMANDS.filter(c => !q || fold(c.label).includes(q) || c.keys.includes(q));
        openMenu('slash', items, caretRect(ta, ls), it => applyCommand(it.id, ls, s), ta);
        return;
      }
      const wiki = /\[\[([^\]\n|#]*)$/.exec(before);
      if (wiki) {
        const q = fold(wiki[1]), start = s - wiki[1].length;
        const names = (opts.suggest?.(q) ?? []).slice(0, 8).map(n => ({label: n.name, hint: n.folder, value: n.name}));
        if (menu && menu.kind === 'wiki') { menu.items = names; menu.index = 0; paintMenu(); placeMenu(); }
        else openMenu('wiki', names, caretRect(ta, start), it => {
          const cur = ta.value, p = ta.selectionStart, after = cur.slice(p), close = after.startsWith(']]') ? 2 : 0;
          const ins = it.value + ']]';
          setValue(cur.slice(0, start) + ins + cur.slice(p + close), start + ins.length);
        }, ta);
        if (menu && !names.length) { closeMenu(); }
        return;
      }
      if (menu && menu.ta === ta) closeMenu();
    }

    function stripPrefix(line) { return line.replace(LINE_PREFIX, ''); }
    function applyCommand(id, lineStart, caret) {
      const v = ta.value.slice(0, lineStart) + ta.value.slice(caret);
      if (id === 'wiki') { setValue(v.slice(0, lineStart) + '[[]]' + v.slice(lineStart), lineStart + 2); return; }
      if (id === 'p') {
        const le = v.indexOf('\n', lineStart), end = le < 0 ? v.length : le;
        setValue(v.slice(0, lineStart) + stripPrefix(v.slice(lineStart, end)) + v.slice(end), lineStart); return;
      }
      if (PREFIX_KINDS.has(id)) {
        const out = B.setLinePrefix(v, lineStart, id);
        setValue(out.value, out.caret); return;
      }
      const t = B.template(id);
      if (!v.trim()) {
        setValue(t.text, t.caret);
        if (id === 'hr') exitBlock();
      } else {
        ta.value = v; ta.setSelectionRange(lineStart, lineStart); sync(); push(false);
        const i = active, b = doc.blocks[i], sep = b.sep;
        b.sep = fixSep(sep);
        const nb = {type: 'paragraph', raw: eol === '\r\n' ? t.text.replace(/\n/g, '\r\n') : t.text, sep};
        suppressBlur = true; ta = null; active = -1;
        doc.blocks.splice(i + 1, 0, B.reparse(nb.raw, nb.sep)[0]);
        renderAll(); push(false); activate(i + 1, t.caret); suppressBlur = false;
      }
    }

    // ---- block operations ---------------------------------------------------------
    function normalizeSeps(lo, hi) {
      for (let k = Math.max(0, lo); k <= Math.min(doc.blocks.length - 2, hi); k++) doc.blocks[k].sep = fixSep(doc.blocks[k].sep);
    }
    function moveBlock(from, to, keepActive) {
      if (to < 0 || to >= doc.blocks.length || from === to) return;
      if (active !== -1) { const n = doc.blocks.length; deactivate(); if (doc.blocks.length !== n) return; }
      const seps = doc.blocks.map(b => b.sep);
      const [b] = doc.blocks.splice(from, 1); doc.blocks.splice(to, 0, b);
      doc.blocks.forEach((x, k) => { x.sep = seps[k]; });
      normalizeSeps(Math.min(from, to) - 1, Math.max(from, to));
      renderAll(); push(false);
      if (keepActive) activate(to, 'end');
      else rows[to]?.querySelector('.grip')?.focus({preventScroll: true});
    }
    function duplicateBlock(i) {
      const b = doc.blocks[i], sep = b.sep; b.sep = fixSep(sep);
      doc.blocks.splice(i + 1, 0, {...b, raw: b.raw, sep});
      renderAll(); push(false); rows[i + 1]?.querySelector('.grip')?.focus({preventScroll: true});
    }
    function deleteBlock(i) {
      const b = doc.blocks[i];
      if (doc.blocks.length === 1) { b.raw = ''; b.type = 'paragraph'; }
      else { if (i === doc.blocks.length - 1) doc.blocks[i - 1].sep = b.sep; doc.blocks.splice(i, 1); }
      renderAll(); push(false);
      rows[Math.min(i, rows.length - 1)]?.querySelector('.grip')?.focus({preventScroll: true});
    }
    function convertBlock(i, kind) {
      const b = doc.blocks[i];
      const lines = b.raw.replace(/\r\n/g, '\n').split('\n');
      let out;
      if (b.type === 'code') {
        out = lines.slice(1, /^\s*(```|~~~)/.test(lines[lines.length - 1]) && lines.length > 1 ? -1 : undefined);
      } else out = lines.map(stripPrefix);
      let raw;
      if (kind === 'p') raw = out.join('\n');
      else if (kind === 'h1' || kind === 'h2' || kind === 'h3') raw = '#'.repeat(+kind[1]) + ' ' + out.join(' ').trim();
      else if (kind === 'ul') raw = out.map(l => '- ' + l).join('\n');
      else if (kind === 'ol') raw = out.map((l, n) => (n + 1) + '. ' + l).join('\n');
      else if (kind === 'task') raw = out.map(l => '- [ ] ' + l).join('\n');
      else if (kind === 'quote') raw = out.map(l => '> ' + l).join('\n');
      else if (kind === 'code') raw = '```\n' + out.join('\n') + '\n```';
      else return;
      b.raw = eol === '\r\n' ? raw.replace(/\n/g, '\r\n') : raw;
      doc.blocks.splice(i, 1, ...B.reparse(b.raw, b.sep));
      renderAll(); push(false);
      rows[i]?.querySelector('.grip')?.focus({preventScroll: true});
    }
    function openBlockMenu(i, anchor) {
      if (active !== -1) deactivate();
      menuRow = i;
      const b = doc.blocks[i], r = anchor.getBoundingClientRect();
      const items = [];
      if (i > 0) items.push({label: 'Mover para cima', hint: 'Alt+↑', run: () => moveBlock(i, i - 1)});
      if (i < doc.blocks.length - 1) items.push({label: 'Mover para baixo', hint: 'Alt+↓', run: () => moveBlock(i, i + 1)});
      items.push({label: 'Duplicar', run: () => duplicateBlock(i)}, {label: 'Excluir bloco', run: () => deleteBlock(i)});
      if (['paragraph', 'heading', 'list', 'quote', 'code'].includes(b.type)) {
        items.push({separator: true});
        for (const [id, label] of [['p', 'Texto'], ['h1', 'Título 1'], ['h2', 'Título 2'], ['h3', 'Título 3'], ['ul', 'Lista'], ['ol', 'Lista numerada'], ['task', 'Tarefas'], ['quote', 'Citação'], ['code', 'Código']]) items.push({label: 'Transformar em ' + label.toLowerCase(), run: () => convertBlock(i, id)});
      }
      openMenu('block', items, {x: r.right + 4, y: r.top, h: r.height}, it => it.run(), null, 'menu');
      menu.index = 0; paintMenu();
      menu.el.querySelector('[role=menuitem]')?.focus({preventScroll: true});
    }
    // Block menu: arrow keys move focus between items.
    overlays.addEventListener('keydown', e => {
      if (!menu || menu.kind !== 'block') return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const els = [...menu.el.querySelectorAll('[role=menuitem]')], at = els.indexOf(document.activeElement);
        els[(at + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus();
      } else if (e.key === 'Escape') { e.preventDefault(); closeMenu(); focusRow(); }
    });
    document.addEventListener('pointerdown', e => {
      if (menu && !menu.el.contains(e.target) && e.target !== ta && !e.target.closest?.('.grip')) closeMenu();
    });

    // Grip: drag to reorder (mouse and touch); a tap or Enter opens the block menu.
    function bindGrip(grip, row) {
      grip.addEventListener('keydown', e => {
        const i = rows.indexOf(row);
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveBlock(i, i + (e.key === 'ArrowUp' ? -1 : 1)); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBlockMenu(i, grip); }
      });
      grip.addEventListener('pointerdown', e => {
        if (e.button > 0) return;
        e.preventDefault(); grip.setPointerCapture(e.pointerId);
        const from = rows.indexOf(row), startY = e.clientY; let moving = false, target = from, last = e.clientY, line, raf = 0;
        const place = y => {
          let k = rows.length;
          // Rows are in document order. Locate the insertion point in logarithmic
          // time rather than measuring every block on every animation frame.
          let low=0,high=rows.length;
          while(low<high){const mid=(low+high)>>>1,r=rows[mid].getBoundingClientRect();if(y<r.top+r.height/2)high=mid;else low=mid+1;}
          k=low;
          target = k > from ? k - 1 : k;
          const rr = root.getBoundingClientRect(), ref = k < rows.length ? rows[k].getBoundingClientRect().top : rows[rows.length - 1].getBoundingClientRect().bottom;
          line.style.top = (ref - rr.top - 2) + 'px';
        };
        const loop = () => {
          if (!moving) return;
          const box = scroller.getBoundingClientRect();
          if (last < box.top + 56) scroller.scrollTop -= 14; else if (last > box.bottom - 56) scroller.scrollTop += 14;
          place(last); raf = requestAnimationFrame(loop);
        };
        const move = ev => {
          last = ev.clientY;
          if (!moving && Math.abs(ev.clientY - startY) > 6) {
            moving = true; dragging = true; if (active !== -1) deactivate();
            row.classList.add('drag'); line = document.createElement('div'); line.className = 'drop-line'; root.append(line);
            raf = requestAnimationFrame(loop);
          }
          // The animation frame performs one layout query per frame.
        };
        const finish = ev => {
          grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', finish); grip.removeEventListener('pointercancel', finish);
          cancelAnimationFrame(raf); if(moving&&ev.type!=='pointercancel')place(ev.clientY); line?.remove(); row.classList.remove('drag');
          const was = moving; moving = false; dragging = false;
          if (ev.type === 'pointercancel') return;
          if (was) moveBlock(from, target, false); else openBlockMenu(rows.indexOf(row), grip);
        };
        grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', finish); grip.addEventListener('pointercancel', finish);
      });
    }

    // ---- public --------------------------------------------------------------------
    function load(value) {
      doc = B.parse(value);
      eol = /\r\n/.test(value) ? '\r\n' : '\n';
      if (!doc.blocks.length) doc.blocks.push({type: 'paragraph', raw: '', sep: ''});
      renderAll(); opts.onChange?.(doc);
    }
    // External text (sync, undo, properties): rebuild only if it really differs, keeping the caret.
    function refresh(value) {
      if (value === text()) return;
      const hadFocus = ta && document.activeElement === ta, i = active, caret = ta?.selectionStart ?? 0;
      suppressBlur = true;
      if (ta) { ta = null; active = -1; }
      load(value);
      if (hadFocus && !host.busy()) activate(Math.min(i, doc.blocks.length - 1), caret);
      suppressBlur = false;
    }
    function scrollToBlock(index) {
      const row = rows[index]; if (!row) return;
      row.scrollIntoView({block: 'start', behavior: global.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    }
    function focus() {
      if (active !== -1) { ta?.focus(); return; }
      const last = doc.blocks[doc.blocks.length - 1];
      if (last.type === 'meta') {
        // A note that holds only properties gets a body block to write in.
        const sep = last.sep; last.sep = fixSep(sep);
        doc.blocks.push({type: 'paragraph', raw: '', sep});
        renderAll();
      }
      activate(doc.blocks.length - 1, 'end');
    }
    function isActive() { return active !== -1; }
    function blur() { deactivate(); }
    return {load, refresh, scrollToBlock, focus, blur, isActive, text, doc: () => doc, setQuickbar, reveal};
  }

  global.ScriniumVisual = {create, COMMANDS};
})(typeof globalThis !== 'undefined' ? globalThis : window);
