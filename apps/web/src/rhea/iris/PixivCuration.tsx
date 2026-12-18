import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

const descriptions = {
  pending: 'Curadoria pendente',
  curated: 'Curadoria confirmada · coração privado pendente',
  confirmed: 'Coração privado confirmado por você',
};

type Work = {
  key: string;
  title: string;
  page?: string | null;
  state: keyof typeof descriptions;
};

type Actions = {
  open: (key: string) => void;
  canConfirm: (key: string, curated: boolean) => boolean;
  confirm: (key: string, curated: boolean) => void;
};

export function mountPixivCuration(container: HTMLElement, { open, canConfirm, confirm }: Actions) {
  let root: Root | undefined;
  let works: Work[] = [];
  let busy = false;

  function render() {
    if (!root && !works.length) return;
    const view = root ??= createRoot(container);
    flushSync(() => view.render(works.map(({ key, title, page, state }) => {
      const curated = state === 'curated';
      const openLabel = 'Abrir obra no Pixiv';
      return (
        <li key={key}>
          <p className="meta">{`${title} · ${descriptions[state]}`}</p>
          {curated && (page ? <a href={page} target="_blank" rel="noopener noreferrer"
            onClick={() => open(key)}>{openLabel}</a> : openLabel)}
          {state !== 'confirmed' && <button type="button" className="editorial-action"
            data-open-work={curated ? key : undefined} disabled={busy || !canConfirm(key, curated)}
            onClick={() => confirm(key, curated)}>
            {curated ? 'Confirmei o coração privado' : 'Confirmar curadoria'}
          </button>}
        </li>
      );
    })));
  }

  return {
    show(next: Work[]) {
      works = next;
      render();
    },
    setBusy(next: boolean) {
      if (busy === next) return;
      busy = next;
      render();
    },
    refreshControls: render,
  };
}
