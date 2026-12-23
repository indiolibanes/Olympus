// Scrinium Scriptorium · Markdown block model.
// Markdown stays the canonical document. parse() splits text into blocks and
// serialize() joins them back byte for byte, so the visual editor can never lose
// a construct it does not understand: unknown syntax is just a paragraph.
// Rendering builds DOM with textContent only, so notes cannot inject markup.
(function (global) {
  'use strict';

  function splitLines(text) {
    const lines = [];
    let at = 0;
    while (at < text.length) {
      const nl = text.indexOf('\n', at);
      let body, eol;
      if (nl < 0) { body = text.slice(at); eol = ''; at = text.length; }
      else { body = text.slice(at, nl); eol = '\n'; at = nl + 1; }
      if (eol && body.endsWith('\r')) { body = body.slice(0, -1); eol = '\r\n'; }
      lines.push({body, eol});
    }
    return lines;
  }

  const blank = l => /^[ \t]*$/.test(l.body);
  const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)(.*)$/;
  const QUOTE = /^ {0,3}>/;
  const CALLOUT = /^ {0,3}>[ \t]*\[!([A-Za-z0-9_-]+)\]([+-])?[ \t]*(.*)$/;
  const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
  const DELIM = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

  function fenceOpen(body) {
    const m = FENCE.exec(body);
    if (!m) return null;
    if (m[1][0] === '`' && (m[2] + m[3]).includes('`')) return null;
    return {mark: m[1][0], length: m[1].length, lang: m[2]};
  }
  const fenceClose = (body, open) => {
    const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(body);
    return !!m && m[1][0] === open.mark && m[1].length >= open.length;
  };
  function itemOf(body) {
    const m = ITEM.exec(body);
    if (!m) return null;
    const ordered = /\d/.test(m[2][0]);
    if (ordered && !m[3]) return null;
    if (HR.test(body)) return null;
    let indent = 0;
    for (const ch of m[1]) indent += ch === '\t' ? 4 : 1;
    return {indent, ordered, marker: m[2], number: ordered ? parseInt(m[2], 10) : 0, text: m[3] ?? ''};
  }
  const cells = body => {
    let value = body.trim();
    if (value.startsWith('|')) value = value.slice(1);
    if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
    return value.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  };
  function tableAt(lines, i) {
    const head = lines[i]?.body, delim = lines[i + 1]?.body;
    if (head === undefined || delim === undefined || !head.includes('|') || !DELIM.test(delim) || !delim.includes('-')) return false;
    return cells(head).length === cells(delim).length;
  }
  function startsBlock(lines, i) {
    const b = lines[i].body;
    return !!fenceOpen(b) || HEADING.test(b) || HR.test(b) || QUOTE.test(b) || !!itemOf(b) || tableAt(lines, i);
  }

  function parse(text) {
    const lines = splitLines(String(text));
    const n = lines.length, blocks = [];
    let lead = '', i = 0;
    const take = (from, to) => {
      let raw = '';
      for (let k = from; k < to; k++) raw += lines[k].body + (k < to - 1 ? lines[k].eol : '');
      let sep = lines[to - 1].eol, k = to;
      while (k < n && blank(lines[k])) { sep += lines[k].body + lines[k].eol; k++; }
      return {raw, sep, next: k};
    };
    const push = (type, from, to, extra) => {
      const {raw, sep, next} = take(from, to);
      blocks.push({type, raw, sep, ...extra});
      i = next;
    };
    if (n && lines[0].body.replace(/^\uFEFF/, '') === '---') {
      for (let k = 1; k < n; k++) {
        if (lines[k].body === '---' || lines[k].body === '...') { push('meta', 0, k + 1); break; }
      }
    }
    if (!blocks.length) while (i < n && blank(lines[i])) { lead += lines[i].body + lines[i].eol; i++; }
    while (i < n) {
      const start = i, body = lines[i].body;
      const open = fenceOpen(body);
      let m;
      if (open) {
        let k = i + 1;
        while (k < n && !fenceClose(lines[k].body, open)) k++;
        push('code', i, Math.min(k + 1, n), {lang: open.lang});
      } else if ((m = HEADING.exec(body))) {
        push('heading', i, i + 1, {level: m[1].length});
      } else if (HR.test(body)) {
        push('hr', i, i + 1);
      } else if (QUOTE.test(body)) {
        let k = i;
        while (k < n && QUOTE.test(lines[k].body)) k++;
        const callout = CALLOUT.exec(body);
        push(callout ? 'callout' : 'quote', i, k, callout ? {kind: callout[1].toLowerCase()} : {});
      } else if (tableAt(lines, i)) {
        let k = i + 2;
        while (k < n && !blank(lines[k]) && lines[k].body.includes('|')) k++;
        push('table', i, k);
      } else if (itemOf(body)) {
        let k = i + 1;
        while (k < n && !blank(lines[k]) && (itemOf(lines[k].body) || !startsBlock(lines, k))) k++;
        push('list', i, k);
      } else {
        let k = i + 1;
        // A single line followed by === or --- is a setext heading.
        const under = k < n && /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[k].body);
        if (under) push('heading', i, k + 1, {level: under[1][0] === '=' ? 1 : 2, setext: true});
        else {
          while (k < n && !blank(lines[k]) && !startsBlock(lines, k)) k++;
          push('paragraph', i, k);
        }
      }
      if (i === start) i++; // Defensive: always make progress.
    }
    return {lead, blocks};
  }
  const serialize = doc => doc.lead + doc.blocks.map(b => b.raw + b.sep).join('');

  // Re-detects the blocks of one edited block. More than one result means the edit
  // introduced a blank line or pasted several blocks, so the caller splits it.
  function reparse(raw, sep) {
    const blocks = parse(raw).blocks;
    if (!blocks.length) return [{type: 'paragraph', raw: '', sep}];
    blocks[blocks.length - 1].sep = sep;
    return blocks;
  }

  function title(raw) {
    return raw.split('\n')[0].replace(/^ {0,3}#{1,6}[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '').trim();
  }
  function headingText(block) {
    if (block.setext) return block.raw.split('\n')[0].trim();
    const m = HEADING.exec(block.raw.split('\n')[0]);
    return (m?.[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim();
  }
  function headings(doc) {
    const out = [];
    doc.blocks.forEach((block, index) => {
      if (block.type === 'heading') out.push({index, level: block.level, text: headingText(block)});
    });
    return out;
  }

  // ---- inline ---------------------------------------------------------------
  const RULES = [
    ['esc', /\\([\\`*_{}\[\]()#+\-.!|~=<>])/g],
    ['code', /`([^`\n]+)`/g],
    ['embed', /!\[\[([^\]\n]+)\]\]/g],
    ['wiki', /\[\[([^\]\n]+)\]\]/g],
    ['image', /!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g],
    ['link', /\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g],
    ['auto', /<(https?:\/\/[^>\s]+)>/g],
    ['bold', /\*\*(?!\s)([^\n]+?)(?<!\s)\*\*|__(?!\s)([^\n]+?)(?<!\s)__/g],
    ['strike', /~~(?!\s)([^\n]+?)(?<!\s)~~/g],
    ['mark', /==(?!\s)([^\n]+?)(?<!\s)==/g],
    ['em', /\*(?!\s|\*)([^\n*]+?)(?<!\s)\*|(?<!\w)_(?!\s|_)([^\n_]+?)(?<!\s)_(?!\w)/g],
    ['url', /https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"]/g],
    ['tag', /(?<=^|\s)#[\p{L}\p{N}_\/-]*[\p{L}_\/-][\p{L}\p{N}_\/-]*/gu]
  ];
  const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|heic|bmp)$/i;
  function attachmentKind(name) {
    if (IMAGE_EXT.test(name)) return 'imagem';
    if (/\.pdf$/i.test(name)) return 'PDF';
    if (/\.(mp3|m4a|wav|ogg|flac)$/i.test(name)) return 'áudio';
    if (/\.(mp4|mov|webm|mkv)$/i.test(name)) return 'vídeo';
    return 'arquivo';
  }
  const safeUrl = url => /^(https?:\/\/|mailto:)/i.test(url);
  const el = (doc, tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function inline(parent, text, ctx, depth = 0) {
    const doc = ctx.doc;
    let pos = 0;
    while (pos < text.length) {
      let best = null;
      for (const [name, re] of RULES) {
        if (depth > 3 && ['bold', 'em', 'strike', 'mark', 'link'].includes(name)) continue;
        re.lastIndex = pos;
        const m = re.exec(text);
        if (m && (!best || m.index < best.m.index)) best = {name, m};
      }
      if (!best) { parent.append(text.slice(pos)); break; }
      const {name, m} = best;
      if (m.index > pos) parent.append(text.slice(pos, m.index));
      pos = m.index + m[0].length;
      const inner = m[1] ?? m[2];
      if (name === 'esc') parent.append(m[1]);
      else if (name === 'code') parent.append(el(doc, 'code', 'inline-code', m[1]));
      else if (name === 'bold') inline(parent.appendChild(el(doc, 'strong')), inner, ctx, depth + 1);
      else if (name === 'em') inline(parent.appendChild(el(doc, 'em')), inner, ctx, depth + 1);
      else if (name === 'strike') inline(parent.appendChild(el(doc, 's')), inner, ctx, depth + 1);
      else if (name === 'mark') inline(parent.appendChild(el(doc, 'mark')), inner, ctx, depth + 1);
      else if (name === 'tag') parent.append(el(doc, 'span', 'tag', m[0]));
      else if (name === 'wiki' || name === 'embed') {
        const [targetPart, alias] = m[1].split('|');
        const target = targetPart.split('#')[0].trim();
        if (name === 'embed' && !/\.md$/i.test(target) && /\.\w{2,5}$/.test(target)) {
          parent.append(attachmentCard(doc, target));
        } else {
          const path = ctx.resolve ? ctx.resolve(target) : null;
          const a = el(doc, 'a', 'wikilink' + (name === 'embed' ? ' embed' : ''), (alias ?? targetPart).trim());
          a.href = '#';
          a.dataset.target = target;
          if (path) a.dataset.note = path; else a.dataset.missing = 'true';
          a.title = path ? path : 'Nota não encontrada: ' + target;
          parent.append(a);
        }
      } else if (name === 'image') {
        parent.append(attachmentCard(doc, decodeSafe(m[2]).split('/').pop() || m[1] || 'imagem', m[1]));
      } else if (name === 'link' || name === 'auto' || name === 'url') {
        const href = name === 'link' ? m[2] : name === 'auto' ? m[1] : m[0];
        const label = name === 'link' ? m[1] : href;
        if (safeUrl(href)) {
          const a = el(doc, 'a', 'external');
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
          if (name === 'link') inline(a, label, ctx, depth + 1); else a.textContent = label;
          parent.append(a);
        } else if (name === 'link' && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
          const target = decodeSafe(href).split('#')[0].replace(/\.md$/i, '');
          const path = ctx.resolve ? ctx.resolve(target) : null;
          const a = el(doc, 'a', 'wikilink');
          a.href = '#'; a.dataset.target = target;
          if (path) a.dataset.note = path; else a.dataset.missing = 'true';
          inline(a, label, ctx, depth + 1);
          parent.append(a);
        } else parent.append(m[0]);
      }
    }
  }
  const decodeSafe = s => { try { return decodeURIComponent(s); } catch { return s; } };
  function attachmentCard(doc, name, alt) {
    const card = el(doc, 'span', 'attachment');
    card.dataset.kind = attachmentKind(name);
    card.append(el(doc, 'span', 'attachment-kind', attachmentKind(name)));
    card.append(el(doc, 'span', 'attachment-name', alt && alt !== name ? alt + ' · ' + name : name));
    return card;
  }

  // ---- block rendering ------------------------------------------------------
  function parseList(raw) {
    const items = [];
    raw.split('\n').forEach((line, index) => {
      const body = line.replace(/\r$/, '');
      const item = itemOf(body);
      if (item) {
        const task = /^\[([ xX])\][ \t]+(.*)$/.exec(item.text) || /^\[([ xX])\]$/.exec(item.text);
        items.push({...item, line: index, task: task ? (task[1] === ' ' ? ' ' : 'x') : null,
          text: task ? (task[2] ?? '') : item.text});
      } else if (items.length) items[items.length - 1].text += '\n' + body.trim();
    });
    const indents = [];
    for (const item of items) {
      while (indents.length && item.indent < indents[indents.length - 1]) indents.pop();
      if (!indents.length || item.indent > indents[indents.length - 1]) indents.push(item.indent);
      item.depth = indents.length - 1;
    }
    return items;
  }
  function toggleTask(raw, line) {
    const lines = raw.split('\n');
    if (!lines[line]) return raw;
    lines[line] = lines[line].replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/,
      (all, head, mark) => head + (mark === ' ' ? '[x]' : '[ ]'));
    return lines.join('\n');
  }
  function lineText(parent, text, ctx) {
    text.split('\n').forEach((part, i) => {
      if (i) parent.append(ctx.doc.createElement('br'));
      inline(parent, part, ctx);
    });
  }
  function renderList(block, ctx) {
    const items = parseList(block.raw), doc = ctx.doc;
    const make = item => {
      const list = el(doc, item?.ordered ? 'ol' : 'ul');
      if (item?.ordered && item.number !== 1) list.start = item.number;
      return list;
    };
    const frag = doc.createDocumentFragment();
    const root = make(items[0]);
    frag.append(root);
    const stack = [{depth: 0, list: root, last: null, host: frag}];
    for (const item of items) {
      while (stack.length - 1 > item.depth) stack.pop();
      while (stack.length - 1 < item.depth) {
        const parentLi = stack[stack.length - 1].last;
        const nested = el(doc, item.ordered ? 'ol' : 'ul');
        const host = parentLi ?? stack[stack.length - 1].list;
        host.append(nested);
        stack.push({depth: stack.length, list: nested, last: null, host});
      }
      const top = stack[stack.length - 1];
      // A change of list type at the same level starts a sibling list, as in CommonMark.
      if (top.list.children.length && (top.list.tagName === 'OL') !== !!item.ordered) {
        top.list = make(item); top.host.append(top.list); top.last = null;
      }
      const li = el(doc, 'li', item.task ? 'task' : '');
      if (item.task) {
        const box = el(doc, 'input');
        box.type = 'checkbox'; box.checked = item.task === 'x';
        box.dataset.line = String(item.line);
        box.setAttribute('aria-label', 'Marcar tarefa: ' + item.text.slice(0, 80));
        li.append(box);
        const span = el(doc, 'span', item.task === 'x' ? 'done' : '');
        lineText(span, item.text, ctx);
        li.append(span);
      } else lineText(li, item.text, ctx);
      top.list.append(li);
      top.last = li;
    }
    return frag.childNodes.length === 1 ? frag.firstChild : frag;
  }
  const unquote = raw => raw.split('\n').map(l => l.replace(/\r$/, '').replace(/^ {0,3}> ?/, '')).join('\n');
  function renderChildren(parent, text, ctx, depth) {
    if (depth > 4) { parent.append(el(ctx.doc, 'p', '', text)); return; }
    for (const child of parse(text).blocks) parent.append(renderBlock(child, ctx, depth + 1));
  }
  function renderTable(block, ctx) {
    const doc = ctx.doc, rows = block.raw.split('\n').map(l => l.replace(/\r$/, ''));
    const head = cells(rows[0]);
    const align = cells(rows[1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '');
    const wrap = el(doc, 'div', 'table-wrap');
    const table = el(doc, 'table');
    const fill = (tr, values, tag) => head.forEach((_, i) => {
      const cell = el(doc, tag);
      if (align[i]) cell.dataset.align = align[i];
      inline(cell, values[i] ?? '', ctx);
      tr.append(cell);
    });
    const thead = el(doc, 'thead'), htr = el(doc, 'tr');
    fill(htr, head, 'th'); thead.append(htr); table.append(thead);
    const tbody = el(doc, 'tbody');
    for (const row of rows.slice(2)) { const tr = el(doc, 'tr'); fill(tr, cells(row), 'td'); tbody.append(tr); }
    table.append(tbody); wrap.append(table);
    return wrap;
  }
  function renderBlock(block, ctx, depth = 0) {
    const doc = ctx.doc;
    switch (block.type) {
      case 'heading': {
        const h = el(doc, 'h' + Math.min(6, block.level));
        inline(h, headingText(block), ctx);
        return h;
      }
      case 'list': return renderList(block, ctx);
      case 'quote': {
        const q = el(doc, 'blockquote');
        renderChildren(q, unquote(block.raw), ctx, depth);
        return q;
      }
      case 'callout': {
        const lines = unquote(block.raw).split('\n');
        const m = /^\[!([A-Za-z0-9_-]+)\]([+-])?[ \t]*(.*)$/.exec(lines[0]) ?? [];
        const box = el(doc, 'div', 'callout');
        box.dataset.kind = block.kind || 'note';
        box.append(el(doc, 'p', 'callout-title', (m[3] || '').trim() || (block.kind || 'note').toUpperCase()));
        const body = lines.slice(1).join('\n');
        if (body.trim()) renderChildren(box, body, ctx, depth);
        return box;
      }
      case 'code': {
        const lines = block.raw.split('\n');
        const closed = lines.length > 1 && fenceClose(lines[lines.length - 1].replace(/\r$/, ''), fenceOpen(lines[0].replace(/\r$/, '')) ?? {mark: '`', length: 3});
        const pre = el(doc, 'pre');
        if (block.lang) pre.dataset.lang = block.lang;
        pre.append(el(doc, 'code', '', lines.slice(1, closed ? -1 : undefined).map(l => l.replace(/\r$/, '')).join('\n')));
        return pre;
      }
      case 'table': return renderTable(block, ctx);
      case 'hr': return el(doc, 'hr');
      case 'meta': return ctx.meta ? ctx.meta(block) : el(doc, 'div', 'meta-strip', 'Propriedades');
      default: {
        const p = el(doc, 'p');
        if (!block.raw.trim()) p.className = 'empty';
        lineText(p, block.raw, ctx);
        return p;
      }
    }
  }

  // ---- links ----------------------------------------------------------------
  function links(text) {
    const out = [];
    const doc = parse(text);
    for (const block of doc.blocks) {
      if (block.type === 'code' || block.type === 'meta') continue;
      const src = block.raw.replace(/`[^`\n]*`/g, '');
      for (const m of src.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
        const target = m[2].split('|')[0].split('#')[0].trim();
        if (target) out.push({kind: m[1] ? 'embed' : 'wiki', target});
      }
      for (const m of src.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        if (safeUrl(m[1]) || /^[a-z][a-z0-9+.-]*:/i.test(m[1]) || m[1].startsWith('#')) continue;
        out.push({kind: 'md', target: decodeSafe(m[1]).split('#')[0].replace(/\.md$/i, '')});
      }
      for (const m of src.matchAll(/!\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        if (!safeUrl(m[1])) out.push({kind: 'embed', target: decodeSafe(m[1])});
      }
    }
    return out;
  }
  function attachments(text) {
    const seen = new Set(), out = [];
    for (const link of links(text)) {
      if (link.kind !== 'embed' || /\.md$/i.test(link.target) || !/\.\w{2,5}$/.test(link.target)) continue;
      const name = link.target.split('/').pop();
      if (!seen.has(name)) { seen.add(name); out.push({name, kind: attachmentKind(name)}); }
    }
    return out;
  }

  // ---- text operations used by the toolbar and the slash menu ----------------
  function wrapSelection(value, start, end, left, right = left) {
    const before = value.slice(0, start), mid = value.slice(start, end), after = value.slice(end);
    if (before.endsWith(left) && after.startsWith(right)) {
      return {value: before.slice(0, -left.length) + mid + after.slice(right.length),
        start: start - left.length, end: end - left.length};
    }
    if (mid.startsWith(left) && mid.endsWith(right) && mid.length >= left.length + right.length) {
      const inner = mid.slice(left.length, mid.length - right.length);
      return {value: before + inner + after, start, end: start + inner.length};
    }
    return {value: before + left + mid + right + after, start: start + left.length, end: end + left.length};
  }
  const PREFIX = {h1: '# ', h2: '## ', h3: '### ', ul: '- ', ol: '1. ', task: '- [ ] ', quote: '> '};
  const ANY_PREFIX = /^(\s{0,3}(?:#{1,6}[ \t]+|[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d{1,9}[.)][ \t]+|>[ \t]?))/;
  function setLinePrefix(value, caret, kind) {
    const prefix = PREFIX[kind];
    const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
    let lineEnd = value.indexOf('\n', caret);
    if (lineEnd < 0) lineEnd = value.length;
    const line = value.slice(lineStart, lineEnd);
    const current = ANY_PREFIX.exec(line)?.[0] ?? '';
    const next = current.trim() === prefix.trim() ? '' : prefix;
    const rest = line.slice(current.length);
    return {value: value.slice(0, lineStart) + next + rest + value.slice(lineEnd),
      caret: lineStart + next.length + Math.max(0, Math.min(rest.length, caret - lineStart - current.length))};
  }
  function template(kind) {
    switch (kind) {
      case 'code': return {text: '```\n\n```', caret: 4};
      case 'table': return {text: '| Coluna | Coluna |\n| --- | --- |\n|  |  |', caret: 38};
      case 'callout': return {text: '> [!note] Título\n> ', caret: 19};
      case 'hr': return {text: '---', caret: 3};
      case 'wiki': return {text: '[[]]', caret: 2};
      default: return {text: '', caret: 0};
    }
  }

  global.ScriniumBlocks = {parse, serialize, reparse, headings, headingText, title, links, attachments,
    inline, renderBlock, parseList, toggleTask, wrapSelection, setLinePrefix, template, attachmentKind, cells};
})(typeof globalThis !== 'undefined' ? globalThis : window);
