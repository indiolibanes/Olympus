import { Fragment, useState } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

interface SeriesFile {
  key: number;
  name: string;
  status: string;
  notes: readonly string[];
  links: ReadonlyArray<{ url: string; label: string }>;
}

export interface SeriesEvidenceCard {
  series: string;
  heading: string;
  open: boolean;
  files: () => readonly SeriesFile[];
}

function Card({ model }: { model: SeriesEvidenceCard }) {
  const [files, setFiles] = useState(() => model.open ? model.files() : null);
  return <details data-series={model.series} open={model.open} onToggle={event => {
    if (event.currentTarget.open && !files) setFiles(model.files());
  }}>
    <summary>{model.heading}</summary>
    {files && <ul>{files.map(file => <li key={file.key} data-status={file.status}>
      <span>{file.name}</span>
      <small>
        {file.notes.map((text, index) => <span key={index}>{text}</span>)}
        {file.links.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>)}
      </small>
    </li>)}</ul>}
  </details>;
}

export function mountSeriesEvidence(target: HTMLElement) {
  const root = mountReact(target, null);
  let revision = 0;
  return {
    render(rows: readonly SeriesEvidenceCard[]) {
      flushSync(() => root.render(<Fragment key={++revision}>
        {rows.map(model => <Card key={model.series} model={model} />)}
      </Fragment>));
    },
    unmount: root.unmount,
  };
}
