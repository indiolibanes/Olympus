import { flushSync } from 'react-dom';
import { mountReact } from './foundation/mount';
import { json, request } from './tools.mjs';

interface ReferenceIdentity {
  provider: 'mal' | 'fandom';
  id: string | number;
  community?: string;
}

interface Candidate extends ReferenceIdentity {
  title: string;
  url: string;
  context?: string;
  aliases: string[];
  reference: boolean;
  evidence?: string[];
  compared?: boolean;
}

interface LookupReply {
  matches: Candidate[];
  imdbUrl?: string | null;
  partial?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isLink(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      Boolean(url.hostname) && !url.hostname.includes('%') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isCandidate(value: unknown): value is Candidate {
  return isRecord(value) &&
    (value.provider === 'mal' || value.provider === 'fandom') &&
    (typeof value.id === 'string' || typeof value.id === 'number' && Number.isSafeInteger(value.id)) &&
    (value.community === undefined || typeof value.community === 'string') &&
    typeof value.title === 'string' && isLink(value.url) &&
    (value.context === undefined || typeof value.context === 'string') &&
    isStrings(value.aliases) && typeof value.reference === 'boolean' &&
    (value.evidence === undefined || isStrings(value.evidence)) &&
    (value.compared === undefined || typeof value.compared === 'boolean');
}

function lookupReply(value: unknown): LookupReply {
  if (!isRecord(value) || !Array.isArray(value.matches) || !value.matches.every(isCandidate) ||
      (value.imdbUrl != null && !isLink(value.imdbUrl)) ||
      (value.partial !== undefined && typeof value.partial !== 'boolean')) {
    throw new Error('A RHEA respondeu de forma inesperada.');
  }
  return { matches: value.matches, imdbUrl: typeof value.imdbUrl === 'string' ? value.imdbUrl : null,
    partial: value.partial };
}

export async function publicReferenceImage({ provider, id, community }: ReferenceIdentity, signal: AbortSignal) {
  const params = new URLSearchParams({ provider, id: String(id), ...(community && { community }) });
  const response = await request('image-catalog-reference?' + params, { signal, headers: { Accept: 'image/*' } });
  return response.blob();
}

async function rankReferences(path: string, matches: Candidate[], signal: AbortSignal): Promise<Candidate[]> {
  const choices = matches.filter(item => item.reference).slice(0, 6);
  if (!choices.length || signal.aborted) return matches;
  const { visualEmbedder } = await import('./image-catalog-embedding.mjs');
  if (signal.aborted) return matches;
  const embed = await visualEmbedder();
  if (signal.aborted) return matches;
  const response = await request(path, { signal, headers: { Accept: 'image/*' } });
  const image = await response.blob();
  if (signal.aborted) return matches;
  const source = await embed(image);
  const scores = new Map<Candidate, number>();
  for (const candidate of choices) {
    if (signal.aborted) return matches;
    try {
      const reference = await publicReferenceImage(candidate, signal);
      if (signal.aborted) return matches;
      const vector = await embed(reference);
      if (signal.aborted) return matches;
      if (source.length === vector.length) {
        const score = source.reduce((sum, value, index) => sum + value * (vector[index] ?? 0), 0);
        scores.set(candidate, score);
      }
    } catch { /* Keep the source as a textual candidate if its image is unavailable. */ }
  }
  return [...matches].sort((a, b) => (scores.get(b) ?? -2) - (scores.get(a) ?? -2))
    .map(candidate => scores.has(candidate) ? { ...candidate, compared: true } : candidate);
}

export function mountCharacterReferences(byId: (id: string) => HTMLElement | null, useReference: (candidate: Candidate) => void) {
  const details = byId('online');
  const form = byId('online-search');
  const input = byId('online-query');
  const statusNode = byId('online-status');
  const results = byId('online-results');
  if (!(details instanceof HTMLDetailsElement) || !(form instanceof HTMLFormElement) ||
      !(input instanceof HTMLInputElement) || !statusNode || !results) throw new Error('Incomplete character reference panel');

  const status = statusNode;
  const root = mountReact(results, null);
  const listeners = new AbortController();
  let pending: AbortController | undefined;
  let disposed = false;

  function clear() {
    flushSync(() => root.render(null));
  }

  function render(matches: Candidate[], imdbUrl: LookupReply['imdbUrl'], task: AbortController) {
    flushSync(() => root.render(<>
      {matches.map((candidate, index) => {
        const source = candidate.provider === 'mal' ? 'MyAnimeList' : 'Fandom';
        const info = [source, candidate.context, ...candidate.aliases,
          candidate.evidence?.length ? 'Traços no trecho da fonte: ' + candidate.evidence.join(', ') : '',
          candidate.compared ? 'Comparada visualmente' : ''].filter(Boolean).join(' · ');
        return <li key={index}>
          <a href={candidate.url} target="_blank" rel="noopener noreferrer">{candidate.title}</a>
          <p className="meta">{info}</p>
          {candidate.reference && <button type="button" className="editorial-action" onClick={() => {
            if (pending === task && !task.signal.aborted && !disposed) useReference(candidate);
          }}>Usar como referência</button>}
        </li>;
      })}
      {imdbUrl && <li key="imdb"><a href={imdbUrl} target="_blank" rel="noopener noreferrer">Conferir no IMDb</a></li>}
    </>));
  }

  async function lookup(query: string, path?: string) {
    if (disposed) return;
    pending?.abort();
    const task = new AbortController();
    pending = task;
    clear();
    status.textContent = 'Consultando fontes públicas…';
    try {
      const params = new URLSearchParams({ q: query, ...(path && { mode: 'traits' }) });
      const reply = await json('image-catalog-characters?' + params, { signal: task.signal });
      if (pending !== task) return;
      const found = lookupReply(reply);
      let matches = found.matches;
      if (path && matches.some(item => item.reference)) {
        status.textContent = 'Comparando imagens públicas com a ilustração no navegador…';
        try { matches = await rankReferences(path, matches, task.signal); }
        catch { /* Source links are still useful when the browser cannot compare the images. */ }
        if (pending !== task) return;
      }
      render(matches, found.imdbUrl, task);
      status.textContent = (matches.length ? matches.length + ' candidatos.' : 'Nenhum candidato encontrado.') +
        (path ? ' Traços consultados: ' + query.split('|').map(value => value.trim()).join(', ') + '.' : '') +
        (found.partial ? ' Algumas consultas falharam.' : '');
    } catch (error) {
      if (pending === task) status.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void lookup(input.value);
  }, { signal: listeners.signal });
  return {
    fill(names: string) {
      if (disposed) return;
      details.open = true;
      input.value = names;
      input.focus();
    },
    findByTraits(traits: string[], imagePath: string) {
      if (disposed) return;
      details.open = true;
      status.scrollIntoView({ block: 'nearest' });
      void lookup(traits.join(' | '), imagePath);
    },
    reset() {
      if (disposed) return;
      pending?.abort();
      pending = undefined;
      clear();
      status.textContent = '';
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pending?.abort();
      pending = undefined;
      listeners.abort();
      root.unmount();
      status.textContent = '';
    },
  };
}
