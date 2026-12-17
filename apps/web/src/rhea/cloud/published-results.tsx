import { useState } from 'react';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

const category = { series: 'Series', movie: 'Movie', ova: 'OVA', special: 'Special', unclassified: 'Unclassified' };
const identity = { confirmed: 'Confirmed identity', provisional: 'Provisional identity', ambiguous: 'Ambiguous identity', unclassified: 'Unclassified identity' };
const bytes = new Intl.NumberFormat('en', { notation: 'compact' });

export interface PublishedItem {
  key: string;
  workKey: string;
  title: string;
  alternateTitle?: string | null;
  category: keyof typeof category;
  identity: keyof typeof identity;
  origin: 'primary' | 'backup' | 'optional';
  season?: number | null;
  episode?: number | null;
  episodeTitle?: string | null;
  edition?: string | null;
  slotKey?: string | null;
  releaseKey?: string | null;
  release?: string | null;
  filename?: string | null;
  sizeBytes?: number | null;
  recent?: boolean;
  historyPending?: boolean;
  telegram?: string;
}

interface Occurrence {
  text: string;
  url: string | null;
  synthetic: boolean;
}

interface Branch {
  groups: Map<string, Disclosure>;
  rows: Array<Disclosure | Occurrence>;
}

interface Disclosure extends Branch {
  id: string;
  label: string;
  description?: string;
}

let disclosureId = 0;

function group(parent: Branch, key: string, label: string, description?: string) {
  const existing = parent.groups.get(key);
  if (existing) return existing;
  const disclosure: Disclosure = { id: 'published-panel-' + ++disclosureId, label, description, groups: new Map(), rows: [] };
  parent.groups.set(key, disclosure);
  parent.rows.push(disclosure);
  return disclosure;
}

function safeTelegram(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === 'https://t.me' && !url.username && !url.password && !url.search && !url.hash &&
      /^\/c\/\d+\/\d+(?:\/\d+)?$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

function DisclosureRow({ row }: { row: Disclosure }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <li>
      <button type="button" className="published-disclosure" aria-expanded={expanded} aria-controls={row.id}
        onClick={() => setExpanded(open => !open)}>
        {row.label}<span className="published-mark" aria-hidden="true" />
      </button>
      {row.description !== undefined && <p>{row.description}</p>}
      <div data-panel="" id={row.id} hidden={!expanded}><ul><Rows branch={row} /></ul></div>
    </li>
  );
}

function Rows({ branch }: { branch: Branch }) {
  return branch.rows.map((row, index) => 'groups' in row
    ? <DisclosureRow key={row.id} row={row} />
    : (
      <li key={index}>
        <p>{row.text}</p>
        {row.url && <a href={row.url} target="_blank" rel="noopener noreferrer">Open in Telegram</a>}
        {row.synthetic && <p>Synthetic occurrence · Telegram opening disabled</p>}
      </li>
    ));
}

export function mountPublishedResults(list: Element, origins: Readonly<Record<PublishedItem['origin'], string>>) {
  const react = mountReact(list, null);
  const root: Branch = { groups: new Map(), rows: [] };

  function append(items: readonly PublishedItem[], synthetic: boolean) {
    if (!items.length) return;
    for (const item of items) {
      const description = [item.alternateTitle, category[item.category], identity[item.identity]].filter(Boolean).join(' · ');
      const work = group(root, item.workKey, item.title, description);
      let parent = work;
      if (item.category === 'series') {
        const season = group(work, 'season:' + item.season, item.season != null ? 'Season ' + item.season : 'Unknown season');
        const caption = [item.episode ? 'Episode ' + item.episode : 'Unknown episode', item.episodeTitle].filter(Boolean).join(' · ');
        parent = group(season, item.slotKey ?? item.key, caption);
      } else if (item.edition) {
        parent = group(work, 'edition:' + item.edition, item.edition);
      }
      const release = group(parent, item.releaseKey ?? item.key, item.release ?? 'Release details unknown');
      release.rows.push({
        text: [item.filename, item.sizeBytes && bytes.format(item.sizeBytes) + ' bytes', origins[item.origin],
          item.identity !== 'confirmed' && identity[item.identity], 'Last observed', item.recent && 'Recently indexed',
          item.historyPending && 'Reconciliation pending'].filter(Boolean).join(' · '),
        url: synthetic ? null : safeTelegram(item.telegram),
        synthetic,
      });
    }
    flushSync(() => react.render(<Rows branch={root} />));
  }

  function clear() {
    root.rows.length = 0;
    root.groups.clear();
    flushSync(() => react.render(null));
  }

  return { append, clear, unmount: react.unmount };
}
