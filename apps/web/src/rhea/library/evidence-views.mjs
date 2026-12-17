// Bundled consumers supply typed renderers. Raw MJS consumers retain native rendering.
let mounts;
const renderers = new WeakMap();

export function installLibraryEvidenceViews(views) {
  mounts = views;
}

export function showLibraryEvidence(kind, target, rows, plain) {
  const mount = mounts?.[kind];
  if (!mount) return plain(rows);
  let render = renderers.get(target);
  if (!render && rows.length) {
    render = mount(target, plain);
    renderers.set(target, render);
  }
  if (render) render(rows);
  else plain(rows);
}
