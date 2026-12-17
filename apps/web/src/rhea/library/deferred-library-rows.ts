interface Renderer<Row> {
  render(rows: readonly Row[]): void;
  unmount(): void;
}

type RenderRows<Row> = (rows: readonly Row[]) => void;

export function mountDeferredLibraryRows<Row>(
  list: HTMLElement,
  renderPlainRows: RenderRows<Row>,
  mount: () => Promise<(list: HTMLElement) => Renderer<Row>>,
  { keepPlainRowsWhileLoading = false } = {},
): RenderRows<Row> {
  let rows: readonly Row[] = [];
  let renderer: Renderer<Row> | undefined;
  let loading = false;
  let disposed = false;

  async function loadRenderer() {
    loading = true;
    try {
      const create = await mount();
      // Use the current query or snapshot even when it changed during the import.
      if (!disposed && rows.length) renderer = create(list);
    } catch {
      if (!disposed) renderPlainRows(rows);
    } finally {
      loading = false;
    }
    renderer?.render(rows);
  }

  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    disposed = true;
    rows = [];
    if (renderer) renderer.unmount();
    else list.replaceChildren();
    renderer = undefined;
  });

  return latest => {
    if (disposed) return;
    rows = latest;
    if (renderer) renderer.render(rows);
    else {
      if (keepPlainRowsWhileLoading) renderPlainRows(rows);
      else list.replaceChildren();
      if (rows.length && !loading) void loadRenderer();
    }
  };
}
