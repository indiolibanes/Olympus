// Standalone MJS users keep the native renderer. Astro can install a typed view.
let mount;
const views = new WeakMap();

export function installLibraryTextLists(create) {
  mount = create;
}

export function showLibraryTextList(list, lines) {
  const plain = texts => list.replaceChildren(...texts.map(text => {
    const item = list.ownerDocument.createElement('li');
    item.textContent = text;
    return item;
  }));
  if (!mount) return plain(lines);
  let view = views.get(list);
  if (!view && lines.length) {
    view = mount(list, plain);
    views.set(list, view);
  }
  if (view) view(lines);
  else plain(lines);
}
