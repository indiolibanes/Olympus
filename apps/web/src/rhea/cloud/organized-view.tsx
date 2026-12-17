import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';
import { cloudFormatSize } from './contract.mjs';

export type EntryType = 'episode' | 'film' | 'ova' | 'special' | 'file';

export interface Location {
  id: number | string;
  source?: string;
  name: string;
  link: string;
  size?: number;
  fansub?: string;
  part?: number;
  caption?: string;
}

export interface Media {
  file: Location;
  locations: readonly Location[];
}

interface Entry {
  episode?: number;
  items: readonly [Media, ...Media[]];
}

interface Section {
  key: string;
  type: EntryType;
  season?: number;
  edition?: string;
  entries: readonly Entry[];
}

interface Work {
  key: string;
  title: string;
  sections: readonly Section[];
}

export interface OrganizedWorks {
  series: readonly Work[];
  extra: readonly Media[];
}

const typeLabel = { episode: 'Episódio', film: 'Filme', ova: 'OVA', special: 'Especial', file: 'Arquivo' };
const collectionLabel = { film: 'Filmes', ova: 'OVAs', special: 'Especiais', file: 'Outros arquivos' };
const actionLabel = { episode: 'Abrir episódio', film: 'Abrir filme', ova: 'Abrir OVA', special: 'Abrir especial', file: 'Abrir arquivo' };

function TelegramLink({ label, file, context }: { label: string; file: Location; context: string }) {
  return (
    <a className="tc-btn tc-open-telegram" href={file.link} target="_blank" rel="noopener noreferrer"
      aria-label={label + ' · ' + context}>{label}</a>
  );
}

function Disclosure({ id, label, expanded, children }: {
  id: string;
  label: string;
  expanded: ReadonlySet<string>;
  children: ReactNode;
}) {
  return (
    <details className="tc-disclosure" data-catalog-key={id} open={expanded.has(id)}>
      <summary className="tc-disclosure-title">{label}</summary>
      {children}
    </details>
  );
}

function EntryRow({ entry, type, edition }: { entry: Entry; type: EntryType; edition?: string }) {
  const { items, episode } = entry;
  const label = edition && type === 'film' ? edition : episode !== undefined ? typeLabel[type] + ' ' + episode :
    type === 'file' ? items[0].file.name : typeLabel[type];
  return (
    <li className="tc-catalog-item">
      <strong>{label}</strong>
      <ul className="tc-catalog-versions">
        {items.flatMap(({ locations }) => locations.map(location => (
          <li className="tc-catalog-version" key={JSON.stringify([location.source, location.id])}>
            <div className="tc-file-text">
              <span className="tc-file-name">{location.name}</span>
              <span className="tc-meta">
                {[location.fansub, location.part && 'Parte ' + location.part, cloudFormatSize(location.size)]
                  .filter(Boolean).join(' · ')}
              </span>
              {location.caption && <span className="tc-caption">{location.caption}</span>}
            </div>
            <TelegramLink label={actionLabel[type] + ' no Telegram'} file={location} context={location.name} />
          </li>
        )))}
      </ul>
    </li>
  );
}

function SectionRow({ workKey, section, expanded }: { workKey: string; section: Section; expanded: ReadonlySet<string> }) {
  const { type, season, edition, entries } = section;
  const label = type === 'episode' ? (season === undefined ? 'Temporada sem número' : 'Temporada ' + season)
    : edition || collectionLabel[type];
  return (
    <li>
      <Disclosure id={JSON.stringify([workKey, section.key])} label={label} expanded={expanded}>
        <ul className="tc-catalog-episodes">
          {entries.map(entry => (
            <EntryRow key={entry.episode ?? entry.items[0].file.id} entry={entry} type={type} edition={edition} />
          ))}
        </ul>
      </Disclosure>
    </li>
  );
}

function WorkRow({ work, expanded }: { work: Work; expanded: ReadonlySet<string> }) {
  const firstEpisode = work.sections.find(section => section.type === 'episode')?.entries[0]?.items[0].file;
  const onlySection = work.sections.length === 1 ? work.sections[0] : undefined;
  const firstFilm = onlySection?.type === 'film' ? onlySection.entries[0]?.items[0].file : undefined;
  return (
    <li className="tc-catalog-work">
      <Disclosure id={work.key} label={work.title} expanded={expanded}>
        <ul className="tc-catalog-sections">
          {work.sections.map(section => (
            <SectionRow key={section.key} workKey={work.key} section={section} expanded={expanded} />
          ))}
        </ul>
      </Disclosure>
      {firstEpisode && <TelegramLink label="Abrir série no Telegram" file={firstEpisode} context={work.title} />}
      {firstFilm && <TelegramLink label="Abrir filme no Telegram" file={firstFilm} context={work.title} />}
    </li>
  );
}

export function mountOrganizedWorks(list: HTMLUListElement) {
  const view = mountReact(list, null);
  return {
    clear() {
      flushSync(() => view.render(null));
    },
    render({ series, extra }: OrganizedWorks) {
      const expanded = new Set<string>();
      for (const details of list.querySelectorAll<HTMLDetailsElement>('details[open]')) {
        if (details.dataset.catalogKey !== undefined) expanded.add(details.dataset.catalogKey);
      }
      flushSync(() => view.render(
        <>
          {series.map(work => <WorkRow key={'work:' + work.key} work={work} expanded={expanded} />)}
          {extra.length > 0 && (
            <li className="tc-catalog-work">
              <Disclosure id={JSON.stringify('unclassified')} label="Arquivos sem série identificada" expanded={expanded}>
                <ul className="tc-catalog-episodes">
                  {extra.map(item => <EntryRow key={item.file.id} entry={{ items: [item] }} type="file" />)}
                </ul>
              </Disclosure>
            </li>
          )}
        </>,
      ));
    },
  };
}
