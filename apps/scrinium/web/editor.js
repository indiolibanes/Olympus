// Render the supported Markdown blocks as text nodes. HTML and embeds stay inert.
function renderScriniumMarkdown(target, markdown) {
  const doc = target.ownerDocument;
  const result = doc.createDocumentFragment();
  const append = (parent, tag, text) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  const inline = (parent, text) => {
    const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
      parent.append(text.slice(offset, match.index));
      const value = match[0];
      if (value.startsWith('`')) append(parent,'code',value.slice(1,-1));
      else if (value.startsWith('**')) append(parent,'strong',value.slice(2,-2));
      else append(parent,'em',value.slice(1,-1));
      offset = match.index + value.length;
    }
    parent.append(text.slice(offset));
  };
  let code = null, paragraph = [], list;
  function flush() {
    if (paragraph.length) inline(append(result,'p'),paragraph.join(' '));
    paragraph = [];
  }
  for (const line of markdown.split(/\r?\n/)) {
    if (/^```/.test(line)) {
      flush();
      list = undefined;
      if (code) {
        append(append(result,'pre'),'code',code.join('\n'));
        code = null;
      } else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    const item = /^\s*(?:([-*+])|(\d+[.)]))\s+(.+)$/.exec(line);
    if (item) {
      flush();
      const tag = item[2] ? 'OL' : 'UL';
      if (list?.tagName !== tag) list = append(result,tag.toLowerCase());
      inline(append(list,'li'),item[3]);
      continue;
    }
    list = undefined;
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    if (heading || quote || !line.trim()) {
      flush();
      if (heading) inline(append(result,'h'+heading[1].length),heading[2]);
      if (quote) inline(append(result,'blockquote'),quote[1]);
    } else paragraph.push(line.trim());
  }
  flush();
  if (code) append(append(result,'pre'),'code',code.join('\n'));
  target.replaceChildren(result);
}
