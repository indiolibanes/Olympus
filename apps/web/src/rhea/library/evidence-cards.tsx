import { Fragment, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export interface MetadataEvidence {
  title: string;
  paragraphs: readonly string[];
  links: ReadonlyArray<{ url: string; label: string }>;
}

export interface AuditEvidence {
  sides: ReadonlyArray<{ title: string; counts: readonly string[]; missing: string }>;
  notice: string;
}

function mountEvidence<Row>(target: HTMLElement, view: (row: Row) => ReactNode) {
  const root = mountReact(target, null);
  let frame = 0;
  return {
    render(rows: readonly Row[]) {
      flushSync(() => root.render(<Fragment key={++frame}>
        {rows.map((row, index) => <Fragment key={index}>{view(row)}</Fragment>)}
      </Fragment>));
    },
    unmount: root.unmount,
  };
}

export function mountMetadataEvidence(target: HTMLElement) {
  return mountEvidence<MetadataEvidence>(target, row => <article>
    <h3>{row.title}</h3>
    {row.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
    <div className="library-actions">
      {row.links.map(link => <a key={link.label} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>)}
    </div>
  </article>);
}

export function mountAuditEvidence(target: HTMLElement) {
  return mountEvidence<AuditEvidence>(target, row => <>
    {row.sides.map(side => <section key={side.title}>
      <h4>{side.title}</h4>
      <ul>{side.counts.map((count, index) => <li key={index}>{count}</li>)}</ul>
      {side.missing && <details>
        <summary>Referências de origem das publicações ausentes</summary>
        <p>{side.missing}</p>
      </details>}
    </section>)}
    {row.notice && <p>{row.notice}</p>}
  </>);
}
