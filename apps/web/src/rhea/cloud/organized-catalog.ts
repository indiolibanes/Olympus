export async function mountOrganizedCatalog(root: HTMLElement) {
  try {
    const view = await import('./series-view');
    view.mountSeriesLibrary(root);
  } catch {
    root.textContent = 'Não foi possível carregar a consulta. Recarregue a página para tentar novamente.';
  }
}
