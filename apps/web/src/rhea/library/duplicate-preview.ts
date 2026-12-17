import type { mountDuplicateRows } from './duplicate-rows';

export interface DuplicateRow {
  key: string;
  text: string;
}

type RenderRows = (rows: readonly DuplicateRow[]) => void;

export function mountDuplicatePreview(list: HTMLElement, renderPlainRows: RenderRows): RenderRows {
  let rows: readonly DuplicateRow[] = [];
  let renderer: ReturnType<typeof mountDuplicateRows> | undefined;
  let loading = false;
  let disposed = false;

  async function loadRenderer() {
    loading = true;
    try {
      const { mountDuplicateRows } = await import('./duplicate-rows');
      // The reader may have replaced or cleared the snapshot during the import.
      if (!disposed && rows.length) renderer = mountDuplicateRows(list);
    } catch {
      // Preserve the read-only list even when the optional chunk fails to load.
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
      list.replaceChildren();
      if (rows.length && !loading) void loadRenderer();
    }
  };
}
