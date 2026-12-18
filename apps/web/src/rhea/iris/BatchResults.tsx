import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

type BatchResult = {
  index: number;
  filename: string;
  label: string;
  note: string;
  page?: string;
};

export function mountBatchResults(container: HTMLElement, download: (index: number) => void) {
  let root: Root | undefined;
  let rows: BatchResult[] = [];
  let disabled = true;

  function render() {
    if (!root && !rows.length) return;
    const view = root ??= createRoot(container);
    // The controller disables actions and restores focus in the same event.
    flushSync(() => view.render(rows.map(row => (
      <li key={row.index}>
        {row.page ? <a href={row.page} target="_blank" rel="noopener noreferrer">{row.label}</a> : row.label}
        <p className="meta">{row.note}</p>
        <button type="button" className="editorial-action" data-batch-index={row.index}
          aria-label={`Baixar individualmente · ${row.filename}`} disabled={disabled}
          onClick={() => download(row.index)}>Baixar individualmente</button>
      </li>
    ))));
  }

  return {
    show(nextRows: BatchResult[], nextDisabled: boolean) {
      rows = nextRows;
      disabled = nextDisabled;
      render();
    },
    setDisabled(nextDisabled: boolean) {
      if (disabled === nextDisabled) return;
      disabled = nextDisabled;
      render();
    },
  };
}
