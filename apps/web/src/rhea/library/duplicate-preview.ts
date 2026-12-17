import type { mountDuplicateRows } from './duplicate-rows';

const labels = {
  exact_metadata: 'Metadados iguais',
  telegram_media_identity: 'Mesma referência de mídia',
  verified_sha256: 'SHA-256 igual',
};
const count = new Intl.NumberFormat('pt-BR');

interface DuplicateFinding {
  basis: keyof typeof labels;
  ids: readonly number[];
}

export interface DuplicateRow {
  key: string;
  text: string;
}

function groupRows(findings: readonly DuplicateFinding[]): DuplicateRow[] {
  const groups = new Map<string, { ids: readonly number[]; reasons: string[] }>();
  for (const { ids, basis } of findings) {
    const key = ids.join(',');
    let group = groups.get(key);
    if (!group) {
      group = { ids, reasons: [] };
      groups.set(key, group);
    }
    group.reasons.push(labels[basis]);
  }
  return Array.from(groups, ([key, { ids, reasons }]) => ({
    key,
    text: ids.map(id => '#' + id).join(' e ') + ' · ' + reasons.join(' · '),
  }));
}

export function mountDuplicatePreview(total: HTMLElement, list: HTMLElement) {
  let rows: DuplicateRow[] = [];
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
      if (!disposed) list.replaceChildren(...rows.map(row =>
        Object.assign(list.ownerDocument.createElement('li'), { textContent: row.text })));
    } finally {
      loading = false;
    }
    renderer?.render(rows);
  }

  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    disposed = true;
    rows = [];
    total.textContent = count.format(0);
    if (renderer) renderer.unmount();
    else list.replaceChildren();
    renderer = undefined;
  });

  return (findings: readonly DuplicateFinding[]) => {
    if (disposed) return;
    rows = groupRows(findings);
    total.textContent = count.format(rows.length);
    if (renderer) renderer.render(rows);
    else {
      list.replaceChildren();
      if (rows.length && !loading) void loadRenderer();
    }
  };
}
