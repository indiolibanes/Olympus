import { cloud, CloudError, cloudMessages } from './api.mjs';
import type { CatalogTopic } from './api.mjs';
import { catalogMedia, catalogQueries, catalogTopicLabel, catalogWorks } from './catalog.mjs';
import type { CatalogFile } from './catalog.mjs';
import type { mountOrganizedWorks } from './organized-view';

interface Scope {
  topic?: CatalogTopic;
  q: string;
}

interface Listing {
  scope: Scope;
  files: Map<CatalogFile['id'], CatalogFile>;
  cursors: Map<string, number | undefined>;
  count: number;
}

const topicNames = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

function topicLabel(title: string) {
  const label = catalogTopicLabel(title.replace(/\s*\[\s*new\s*\]$/iu, '').trim());
  return label === '#' ? '0–9' : label;
}

function catalogError(error: unknown) {
  const message = (error instanceof Error && error.message) || cloudMessages.unavailable;
  return error instanceof CloudError && error.retryAfter ?
    message + ' Aguarde ' + error.retryAfter + ' s e tente novamente.' : message;
}

export async function mountOrganizedCatalog(root: HTMLElement) {
  function get<T extends HTMLElement>(id: string, kind: new () => T): T {
    const node = root.querySelector('#tc-catalog-' + id);
    if (!(node instanceof kind)) throw new Error('Missing organized catalog control: ' + id);
    return node;
  }

  const form = get('filters', HTMLFormElement);
  const folder = get('folder', HTMLSelectElement);
  const query = get('query', HTMLInputElement);
  const status = get('status', HTMLElement);
  const refresh = get('refresh', HTMLButtonElement);
  const submitControl = form.querySelector('button[type="submit"]');
  if (!(submitControl instanceof HTMLButtonElement)) throw new Error('Missing organized catalog submit control');
  const submit = submitControl;
  const more = get('more', HTMLButtonElement);
  const empty = get('empty', HTMLElement);
  const topicLink = get('topic-link', HTMLAnchorElement);
  const list = get('list', HTMLUListElement);
  submit.disabled = true;
  refresh.disabled = true;

  let works: ReturnType<typeof mountOrganizedWorks>;
  try {
    const view = await import('./organized-view');
    works = view.mountOrganizedWorks(list);
  } catch {
    status.textContent = 'Não foi possível carregar a consulta. Recarregue a página para tentar novamente.';
    return;
  }

  let topics: CatalogTopic[] = [];
  let request: AbortController | undefined;
  let pendingScope: Scope | undefined;
  let listing: Listing | undefined;
  const url = new URL(location.href);
  let initialTopic = url.searchParams.get('topico');
  let initialLetter = url.searchParams.get('letra');
  query.value = (new URLSearchParams(url.hash.slice(1)).get('consulta') ?? url.searchParams.get('consulta') ?? '').slice(0, 80);

  function selectedScope(): Scope {
    return { topic: topics.find(topic => String(topic.id) === folder.value), q: query.value.trim() };
  }

  function start() {
    request?.abort();
    const current = new AbortController();
    request = current;
    pendingScope = undefined;
    form.setAttribute('aria-busy', 'true');
    more.disabled = true;
    return current;
  }

  function finish(current: AbortController) {
    if (request !== current) return;
    request = undefined;
    pendingScope = undefined;
    form.removeAttribute('aria-busy');
    more.disabled = false;
  }

  async function readEntries(scope: Scope, current: AbortController, previous?: Listing) {
    const { signal } = current;
    const { topic, q } = scope;
    pendingScope = previous ? undefined : scope;
    empty.hidden = true;
    if (!previous) {
      listing = undefined;
      topicLink.hidden = !topic;
      if (topic) topicLink.href = topic.link;
      else topicLink.removeAttribute('href');
      works.clear();
      more.hidden = true;
      if (!topic && !q) {
        status.textContent = topics.length ? 'Escolha um tópico ou busque no acervo.' : 'Nenhum tópico organizado está disponível.';
        return;
      }
    }

    status.textContent = previous ? 'Carregando mais arquivos…' : 'Consultando o acervo…';
    const files = new Map(previous?.files);
    const cursors = previous?.cursors ?? new Map(catalogQueries(q).map(query => [query, undefined]));
    const next = new Map<string, number | undefined>();
    let changed = !previous;
    let partial = false;
    let failure: string | undefined;
    for (const [query, before] of cursors) {
      try {
        const page = await cloud.organizedEntries({ folder: topic?.id, q: query, before }, signal);
        if (signal.aborted) return;
        if (page.source !== 'archive' || page.status === 'unavailable' || page.status === 'blocked') {
          failure = 'Não foi possível acessar os arquivos deste tópico.';
          if (previous && page.source === 'archive' && page.status === 'unavailable') next.set(query, before);
          continue;
        }
        partial ||= page.status === 'partial';
        for (const file of page.files) {
          if (file.role !== 'organized') continue;
          files.set(file.id, file);
          changed = true;
        }
        const cursor = Number(page.next);
        if (Number.isSafeInteger(cursor) && cursor > 0 && (before === undefined || cursor < before)) {
          next.set(query, cursor);
        }
      } catch (error) {
        if (signal.aborted) return;
        failure = catalogError(error);
        if (previous) next.set(query, before);
      }
    }

    let count = previous?.count ?? 0;
    if (changed) {
      const items = catalogMedia([...files.values()]);
      works.render(catalogWorks(items));
      count = items.length;
    }
    listing = { scope, files, cursors: next, count };
    more.hidden = !next.size;
    const summary = count ? count + (count === 1 ? ' arquivo encontrado.' : ' arquivos encontrados.') : '';
    status.textContent = [summary, failure ?? (partial ? 'A lista pode ser parcial.' : '')].filter(Boolean).join(' ');
    empty.hidden = Boolean(count || failure);
    empty.textContent = next.size ? 'Nenhum resultado nesta página. Carregue mais para continuar.' : 'Nenhum arquivo encontrado.';
  }

  async function search(append = false) {
    const previous = append ? listing : undefined;
    if (append && (request || !previous?.cursors.size)) return;
    const scope = previous?.scope ?? selectedScope();
    if (!append && pendingScope?.q === scope.q && pendingScope.topic?.id === scope.topic?.id) return;

    const current = start();
    try {
      await readEntries(scope, current, previous);
    } finally {
      finish(current);
    }
  }

  async function load() {
    const current = start();
    const { signal } = current;
    status.textContent = 'Carregando os tópicos organizados…';
    submit.disabled = true;
    folder.disabled = true;
    refresh.disabled = true;
    try {
      const result = await cloud.organizedTopics(signal);
      if (signal.aborted) return;
      const source = result.sources.find(row => row.key === 'archive');
      if (!source || source.status === 'unavailable' || source.status === 'blocked') {
        status.textContent = 'O acervo organizado está indisponível. Use Atualizar tópicos para tentar novamente.';
        return;
      }
      const selected = folder.value;
      topics = source.topics.filter(topic => topic.role === 'organized').sort((a, b) => topicNames.compare(a.title, b.title));
      folder.replaceChildren(new Option('Todos os tópicos organizados', ''), ...topics.map(topic =>
        new Option(topicLabel(topic.title), String(topic.id))));
      if (topics.some(topic => String(topic.id) === selected)) folder.value = selected;
      const linked = topics.find(topic => String(topic.id) === initialTopic ||
        (initialLetter && (topicLabel(topic.title).toUpperCase() === initialLetter.toUpperCase() ||
          (initialLetter === '#' && topicLabel(topic.title) === '0–9') ||
          (initialLetter === 'B' && topicLabel(topic.title) === 'β'))));
      if (linked) folder.value = String(linked.id);
      initialTopic = initialLetter = null;
      const scope = selectedScope();
      await readEntries(scope, current);
      if (!signal.aborted && source.status === 'partial' && !scope.topic && !scope.q) {
        status.textContent = 'A lista de tópicos está parcial. Você pode consultar os tópicos disponíveis.';
      }
    } catch (error) {
      if (!signal.aborted) status.textContent = catalogError(error);
    } finally {
      if (request === current) {
        refresh.disabled = false;
        folder.disabled = !topics.length;
        submit.disabled = false;
        finish(current);
      }
    }
  }

  form.addEventListener('submit', event => { event.preventDefault(); if (!refresh.disabled) void search(); });
  folder.addEventListener('change', () => {
    if (folder.disabled) return;
    const current = new URL(location.href);
    current.searchParams.delete('letra');
    if (folder.value) current.searchParams.set('topico', folder.value);
    else current.searchParams.delete('topico');
    history.replaceState(null, '', current);
    void search();
  });
  more.addEventListener('click', () => { void search(true); });
  refresh.addEventListener('click', () => { if (!refresh.disabled) void load(); });
  void load();
}
