import * as React from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

type Media = {
  key: number;
  title: string;
  label: string;
  page: string;
  token?: string;
  historyKey?: string;
  preview?: string | null;
  credit?: string | null;
  sourceDeleted?: boolean;
  ai?: boolean | null;
};

type GalleryActions = {
  isSelected: (token: string) => boolean;
  historyLabel: (key: string) => string;
  changeSelection: (token: string, checked: boolean) => void;
};

type CardProps = {
  item: Media;
  badge: string;
  checked: boolean;
  disabled: boolean;
  changeSelection: GalleryActions['changeSelection'];
};

const MediaCard = React.memo(function MediaCard({ item, badge, checked, disabled, changeSelection }: CardProps) {
  const { token } = item;
  const notes = [
    item.sourceDeleted && 'Publicação marcada como excluída na origem',
    item.ai === true && 'Ilustração marcada como IA na origem',
  ].filter(Boolean).join(' · ');

  return (
    <li>
      <img alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
        src={item.preview || undefined} hidden={!item.preview} />
      <label className="iris-check">
        {token && <input type="checkbox" checked={checked} disabled={disabled}
          onChange={event => changeSelection(token, event.currentTarget.checked)} />}
        <span className="iris-file" title={item.label !== item.title ? item.title : undefined}>{item.label}</span>
      </label>
      <a className="meta" href={item.page} target="_blank" rel="noopener noreferrer">
        {item.credit ? `Origem · ${item.credit}` : 'Abrir origem'}
      </a>
      {notes && <p className="meta">{notes}</p>}
      {item.historyKey && <p className="meta" hidden={!badge}>{badge}</p>}
      {!token && <p className="meta muted">Acima do limite por arquivo.</p>}
    </li>
  );
});

export function mountMediaCards(container: HTMLElement, { isSelected, historyLabel, changeSelection }: GalleryActions) {
  let root: Root | undefined;
  let items: Media[] = [];
  let busy = false;

  function render() {
    if (!root && !items.length) return;
    const view = root ??= createRoot(container);
    flushSync(() => view.render(items.map(item => (
      <MediaCard key={item.key} item={item} checked={Boolean(item.token && isSelected(item.token))}
        badge={item.historyKey ? historyLabel(item.historyKey) : ''} disabled={busy}
        changeSelection={changeSelection} />
    ))));
  }

  return {
    show(next: Media[]) {
      items = next;
      render();
    },
    setBusy(next: boolean) {
      if (busy === next) return;
      busy = next;
      render();
    },
    refresh: render,
  };
}
