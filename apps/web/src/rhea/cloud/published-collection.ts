import { apiPath, host } from '../host.mjs';
import type { PublishedItem, mountPublishedResults } from './published-results';

const contract = 'rhea-collection-v1';
const origins = { primary: 'Primary archive (A)', backup: 'Backup archive (B)', optional: 'Optional origin (C)' };
const messages = {
  changed: 'The published view or your access changed. Restart the search.',
  access_unavailable: 'Collection access is unavailable.',
  unavailable: 'Search is temporarily unavailable.',
  source_unavailable: 'The indexed source is unavailable.',
  unsupported: 'This host does not support the published collection.',
  not_indexed: 'No authorized source has been indexed yet.',
};

interface PublishedSource {
  origin: keyof typeof origins;
  indexed?: boolean;
  lastFullAt?: number | null;
  lastSyncAt?: number | null;
  lastReconciledAt?: number | null;
  layerLimit?: boolean;
  needsFull?: boolean;
  historyPending?: boolean;
  paused?: boolean;
  sourceUnavailable?: boolean;
}

interface PublishedStatus {
  sources: readonly PublishedSource[];
  operations: readonly unknown[];
  synthetic?: boolean;
}

interface PublishedReply extends Partial<PublishedStatus> {
  contract?: string;
  state?: string;
  items?: PublishedItem[];
  next?: string | null;
  partial?: boolean;
}

function messageFor(state: string | undefined) {
  return state !== undefined && Object.hasOwn(messages, state) ? messages[state as keyof typeof messages] : undefined;
}

export async function mountPublishedCollection(container: HTMLElement, legacy: () => void) {
  if (host.publishedCollectionRoute !== true) return legacy();
  const form = container.querySelector<HTMLFormElement>('[data-catalog-form]');
  const q = form?.querySelector<HTMLInputElement>('input[name=q]');
  const category = form?.querySelector<HTMLSelectElement>('select[name=category]');
  const origin = form?.querySelector<HTMLSelectElement>('select[name=origin]');
  const status = container.querySelector<HTMLElement>('[data-catalog-status]');
  const freshness = container.querySelector<HTMLElement>('[data-catalog-freshness]');
  const sourceDetails = container.querySelector<HTMLDetailsElement>('[data-catalog-source-details]');
  const sourceList = container.querySelector<HTMLUListElement>('[data-catalog-sources]');
  const more = container.querySelector<HTMLButtonElement>('[data-catalog-more]');
  const restart = container.querySelector<HTMLButtonElement>('[data-catalog-restart]');
  const letters = container.querySelector('[data-catalog-letters]');
  const resultList = container.querySelector('[data-catalog-results]');
  const operationsButton = container.querySelector<HTMLButtonElement>('[data-catalog-operations]');
  if (!form || !q || !category || !origin || !status || !freshness || !sourceDetails || !sourceList ||
      !more || !restart || !letters || !resultList || !operationsButton) return;

  let results: ReturnType<typeof mountPublishedResults> | undefined;
  let controller: AbortController | undefined;
  let next: string | null = null;
  let serial = 0;
  let count = 0;
  let letter = '';
  let disposed = false;
  const reset = () => { results?.clear(); count = 0; next = null; };
  const clearPrivateView = () => {
    reset();
    freshness.textContent = '';
    sourceList.replaceChildren();
    sourceDetails.hidden = true;
    for (const option of origin.options) {
      if (option.value) option.hidden = option.disabled = true;
    }
    document.dispatchEvent(new CustomEvent<PublishedStatus>('rhea:published-collection-status', { detail: { sources: [], operations: [] } }));
  };
  const fromURL = () => {
    const params = new URL(location.href).searchParams;
    const fields = { q, category, origin };
    for (const key of ['q', 'category', 'origin'] as const) fields[key].value = params.get('collection-' + key) ?? '';
    const initialLetter = params.get('collection-letter') ?? '';
    letter = /^[A-Z#]$/.test(initialLetter) ? initialLetter : '';
    for (const button of letters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.letter === letter));
  };

  const load = async (append = false, initial = false) => {
    if (disposed) return;
    controller?.abort();
    controller = new AbortController();
    const id = ++serial;
    if (!append) reset();
    more.disabled = true;
    restart.hidden = true;
    status.textContent = 'Searching the authorized collection…';
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (typeof value === 'string' && value) params.append(key, value);
    }
    if (letter) params.set('letter', letter);
    if (append && next) params.set('cursor', next);
    if (!append && !initial) {
      const url = new URL(location.href);
      for (const key of ['q', 'category', 'origin', 'letter']) {
        const value = key === 'q' ? null : params.get(key);
        if (value !== null) url.searchParams.set('collection-' + key, value);
        else url.searchParams.delete('collection-' + key);
      }
      history.replaceState(null, '', url);
    }
    try {
      const response = await fetch(apiPath('published-collection') + '?' + params, {
        credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
      });
      if (id !== serial) return;
      const body: PublishedReply = await response.json().catch(() => ({})) ?? {};
      if (id !== serial) return;
      if (initial && response.status === 404 && body.contract === contract && body.state === 'unsupported') return legacy();
      container.hidden = false;
      document.body.classList.add('published-cloud-active');
      const heading = document.querySelector('[data-cloud-label]');
      if (heading) {
        if (heading.lastChild?.nodeType === Node.TEXT_NODE) heading.lastChild.textContent = 'Cloud';
        const hero = heading.closest('header');
        hero?.setAttribute('lang', 'en');
        const overline = hero?.querySelector('[data-cloud-overline]');
        const intro = hero?.querySelector('[data-cloud-intro]');
        if (overline) overline.textContent = 'Anime archive';
        if (intro) intro.textContent = 'Explore works, episodes and releases from your authorized collection.';
      }
      if (body.contract !== contract || !response.ok) {
        clearPrivateView();
        const denied = response.status === 401 || response.status === 403;
        status.textContent = denied ? messages.access_unavailable : messageFor(body.state) ?? messages.unavailable;
        restart.hidden = denied || body.state === 'access_unavailable';
        if (append && body.state === 'changed') restart.focus();
        return;
      }
      const items = body.items;
      if (!Array.isArray(items)) throw new Error('Missing published collection items');
      if (items.length && !results) {
        const { mountPublishedResults } = await import('./published-results');
        if (id !== serial) return;
        results = mountPublishedResults(resultList, origins);
      }
      const synthetic = body.synthetic === true;
      const sources = body.sources ?? [];
      for (const option of origin.options) {
        if (option.value) option.hidden = option.disabled = !sources.some(source => source.origin === option.value);
      }
      const lastSync = Math.max(0, ...sources.map(source => source.lastSyncAt ?? 0));
      freshness.textContent = [synthetic && 'Synthetic demonstration', lastSync &&
        'Latest incremental sync ' + new Date(lastSync).toLocaleDateString('en')].filter(Boolean).join(' · ');
      sourceDetails.hidden = !sources.length;
      sourceList.replaceChildren(...sources.map(source => {
        const li = document.createElement('li');
        li.textContent = [
          origins[source.origin],
          source.lastFullAt && 'Latest scope traversal ' + new Date(source.lastFullAt).toLocaleDateString('en'),
          source.lastSyncAt && 'Last incremental sync ' + new Date(source.lastSyncAt).toLocaleDateString('en'),
          source.lastReconciledAt && 'Last reconciliation ' + new Date(source.lastReconciledAt).toLocaleDateString('en'),
          source.layerLimit && 'Incremental layer limit reached',
          source.needsFull && 'Incomplete incremental chain · full reconciliation needed',
          source.historyPending && 'History reconciliation pending',
          source.paused && 'Index paused',
          source.sourceUnavailable && 'Source unavailable',
        ].filter(Boolean).join(' · ');
        return li;
      }));
      if (!append) document.dispatchEvent(new CustomEvent<PublishedStatus>('rhea:published-collection-status',
        { detail: { sources, operations: body.operations ?? [], synthetic } }));
      results?.append(items, synthetic);
      count += items.length;
      next = body.next ?? null;
      status.textContent = messageFor(body.state) ?? (!count
        ? next ? 'No match in this part of the collection. Load more to continue searching.' : body.partial ? 'No matches in the indexed portion. Coverage is partial.' : 'No results for these filters.'
        : count + ' authorized occurrences loaded.' + (body.partial ? ' Results are partial.' : ''));
    } catch (error) {
      if (id !== serial || (error instanceof Error && error.name === 'AbortError')) return;
      container.hidden = false;
      clearPrivateView();
      status.textContent = messages.unavailable;
      restart.hidden = false;
    } finally {
      if (id === serial) { more.hidden = !next; more.disabled = !next; }
    }
  };

  fromURL();
  const locationURL = new URL(location.href);
  if (locationURL.searchParams.has('collection-q')) {
    locationURL.searchParams.delete('collection-q');
    history.replaceState(null, '', locationURL);
  }
  form.addEventListener('submit', event => { event.preventDefault(); void load(); });
  letters.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-letter]') : null;
    if (!button) return;
    letter = button.dataset.letter ?? '';
    for (const item of letters.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
    void load();
  });
  more.addEventListener('click', () => { if (next) void load(true); });
  restart.addEventListener('click', () => { q.focus(); void load(); });
  operationsButton.addEventListener('click', () =>
    document.querySelector<HTMLButtonElement>('[data-operations-center] [data-open]')?.click());
  window.addEventListener('pagehide', event => {
    serial++;
    controller?.abort();
    controller = undefined;
    if (!event.persisted) {
      disposed = true;
      results?.unmount();
      results = undefined;
    }
    clearPrivateView();
    more.hidden = true;
    status.textContent = '';
  });
  window.addEventListener('pageshow', event => { if (event.persisted && !container.hidden) void load(); });
  await load(false, true);
}
