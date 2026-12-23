// Applies the saved appearance before the first paint. UI preferences only: no vault data.
(() => {
  const root = document.documentElement;
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem('scrinium.scriptorium.ui.v1')) ?? {}; } catch { /* Storage can be unavailable. */ }
  const themes = ['claro', 'umbra', 'papyrus', 'nox'];
  const light = globalThis.matchMedia?.('(prefers-color-scheme: light)').matches;
  root.dataset.theme = themes.includes(prefs.theme) ? prefs.theme : light ? 'claro' : 'umbra';
  root.dataset.density = prefs.density === 'compact' ? 'compact' : 'comfortable';
})();
