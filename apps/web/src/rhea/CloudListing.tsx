import { createPortal, flushSync } from 'react-dom';
import { mountReact } from './foundation/mount';
import { glyphPath } from './file-icons';

interface Row {
  id: string;
  name: string;
  kind: string;
  meta: string;
  open?: () => void;
  rename?: () => void;
  pick?: () => void;
}

export interface Listing {
  trail: { name: string; open: () => void }[];
  search: string;
  rows: Row[];
}

function Glyph({ name, className = 'fx-glyph' }: { name: string; className?: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
    <path d={glyphPath(name)} />
  </svg>;
}

function Tile({ kind }: { kind: string }) {
  return <span className="fx-icon" data-kind={kind} aria-hidden="true"><Glyph name={kind} /></span>;
}

function FileRow({ row, selected }: { row: Row; selected: boolean }) {
  const rename = 'Renomear ' + row.name;
  const pick = 'Selecionar ' + row.name + ' para mover';
  const label = <bdi>{row.name}</bdi>;
  return <li className="fx-row" data-kind={row.kind} data-file-id={row.id}
    data-openable={row.open ? '' : undefined} data-selected={selected ? '' : undefined}
    onClick={event => {
      if (event.target instanceof Element && !event.target.closest('button, a')) row.open?.();
    }}>
    <Tile kind={row.kind} />
    <div className="fx-main">
      {row.open
        ? <button type="button" className="fx-name" aria-label={'Abrir ' + row.name} onClick={row.open}>{label}</button>
        : <span className="fx-name">{label}</span>}
      <p className="fx-meta">{row.meta}</p>
    </div>
    <div className="fx-actions">
      {row.rename && <button type="button" className="fx-btn" aria-label={rename} title={rename}
        onClick={row.rename}><Glyph name="rename" /></button>}
      {row.pick && <button type="button" className="fx-btn" aria-label={pick} title={pick}
        data-pick="" aria-pressed={selected} onClick={row.pick}><Glyph name="move" /></button>}
      {row.open && <Glyph name="chevron" className="fx-glyph fx-chevron" />}
    </div>
  </li>;
}

// The shell owns both containers. One page lifetime owns their contents,
// including the portal. Selection updates preserve the focused button.
export function mountListing(list: Element, crumbs: Element, page: Listing, initial?: string) {
  const { trail, search, rows } = page;
  const content = (selected?: string) => <>
    {createPortal(trail.map((item, i) =>
      <button key={i} type="button" className="fx-crumb" onClick={item.open}
        aria-current={!search && i === trail.length - 1 ? 'location' : undefined}>{item.name}</button>
    ), crumbs)}
    {rows.map(row => <FileRow key={row.id} row={row} selected={row.id === selected} />)}
    {!rows.length && <li className="fx-empty">
      <Tile kind={search ? 'other' : 'folder'} />
      <p>{search ? 'Nenhum resultado para “' + search + '”.' : 'Esta pasta está vazia.'}</p>
    </li>}
  </>;
  const root = flushSync(() => mountReact(list, content(initial)));
  return {
    select(id?: string) { flushSync(() => root.render(content(id))); },
    unmount: root.unmount,
  };
}
