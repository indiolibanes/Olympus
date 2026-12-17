import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';

interface Candidate {
  provider: string;
  id: string | number;
  community?: string;
  title: string;
  context?: string;
  reference: boolean;
}

interface Options {
  mount: typeof mountReact;
  query: HTMLInputElement;
  search: HTMLButtonElement;
  file: HTMLInputElement;
  list: HTMLElement;
  characters(query: string, mode: 'name', signal: AbortSignal): Promise<{ matches: Candidate[] }>;
  reference(candidate: Candidate, signal: AbortSignal): Promise<Blob>;
  setCharacter(query: string): void;
  setReference(image: Blob, label: string, signal: AbortSignal): Promise<void>;
  status(message: string): void;
  compare(): Promise<void>;
}

const message = (error: unknown, fallback: string) => error instanceof Error && error.message || fallback;

export function mountCharacterPicker(options: Options) {
  const { query, search, file, list, status } = options;
  const root = options.mount(list, null);
  const listeners = new AbortController();
  let lookup: AbortController | undefined;
  let preparation: AbortController | undefined;
  let candidates: Candidate[] = [];
  let selected: Candidate | undefined;

  function render(notice?: string, muted = true) {
    const rows = notice ? h('li', { className: muted ? 'meta muted' : 'meta' }, notice)
      : candidates.map(candidate => h('li', { key: JSON.stringify([candidate.provider, candidate.community, candidate.id]) },
        h('button', {
          type: 'button',
          'aria-pressed': selected === candidate,
          disabled: !candidate.reference,
          title: candidate.reference ? 'Usar como referência visual' : 'Sem imagem de referência pública',
          onClick() {
            if (candidate.reference && candidates.includes(candidate)) {
              void prepare(candidate.title, signal => options.reference(candidate, signal), candidate);
            }
          },
        }, candidate.title + (candidate.context ? ' · ' + candidate.context : ''))));
    flushSync(() => root.render(rows));
  }

  function cancelPreparation() {
    if (!preparation) return;
    preparation.abort();
    preparation = undefined;
    status('');
  }

  function clearResults() {
    lookup?.abort();
    lookup = undefined;
    cancelPreparation();
    candidates = [];
    selected = undefined;
  }

  async function find() {
    const text = query.value.trim();
    options.setCharacter(text);
    clearResults();
    if (text.length < 2) { render(); return; }

    const current = lookup = new AbortController();
    render('Consultando fontes públicas…');
    try {
      const found = await options.characters(text, 'name', current.signal);
      if (current.signal.aborted) return;
      candidates = found.matches.slice(0, 8);
      render(candidates.length ? undefined : 'Nenhuma referência encontrada.');
    } catch (error) {
      if (!current.signal.aborted) render(message(error, 'As fontes públicas estão indisponíveis.'), false);
    } finally {
      if (lookup === current) lookup = undefined;
    }
  }

  async function prepare(label: string, load: (signal: AbortSignal) => Blob | Promise<Blob>, candidate?: Candidate) {
    cancelPreparation();
    const current = preparation = new AbortController();
    const { signal } = current;
    if (candidate) status('Preparando a referência…');
    try {
      const image = await load(signal);
      if (signal.aborted) return;
      await options.setReference(image, label, signal);
      if (signal.aborted) return;
      if (candidate || selected) {
        selected = candidate;
        render();
      }
      status('Referência: ' + label + (candidate ? '. Compare as imagens da pasta.' : '.'));
      preparation = undefined;
      await options.compare();
    } catch (error) {
      if (!signal.aborted) status(message(error, candidate ? 'Não foi possível usar esta referência.' : 'Não foi possível ler esta imagem.'));
    } finally {
      if (preparation === current) preparation = undefined;
    }
  }

  const events = { signal: listeners.signal };
  search.addEventListener('click', () => void find(), events);
  query.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void find(); } }, events);
  query.addEventListener('input', () => {
    options.setCharacter(query.value);
    clearResults();
    render();
  }, events);
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    if (chosen.size > 12 * 1024 ** 2) { status('Escolha uma imagem de até 12 MiB.'); return; }
    void prepare(chosen.name, () => chosen);
  }, events);

  return {
    reset() {
      query.value = '';
      file.value = '';
      options.setCharacter('');
      clearResults();
      status('');
      render();
    },
    dispose() {
      listeners.abort();
      clearResults();
      root.unmount();
    },
  };
}
