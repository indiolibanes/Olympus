import type { Entry, ListingState } from './listing';

const viewNames = {
  shared: 'Compartilhados comigo', drives: 'Drives compartilhados', starred: 'Favoritos',
  recent: 'Recentes', trash: 'Lixeira',
};
type View = keyof typeof viewNames;
const isView = (value: string): value is View => Object.hasOwn(viewNames, value);

interface Options {
  root: Entry;
  state: Pick<ListingState, 'folder' | 'trail' | 'collection' | 'search' | 'view' | 'kind'>;
  byId(id: 'gd-q'): HTMLInputElement;
  byId(id: string): HTMLElement;
  load(): Promise<void>;
  closeDetail(): void;
}

export function createDriveNavigation({ root, state, byId, load, closeDetail }: Options) {
  const events = new AbortController();
  const query = byId('gd-q');

  function collectionButtons() {
    return byId('gd-rail').querySelectorAll<HTMLElement>('[data-collection]');
  }

  function syncRail() {
    if (state.collection) {
      for (const button of collectionButtons()) {
        const key = button.dataset.collection ?? '';
        const id = state.collection.children.get(key)?.id;
        button.hidden = Boolean(key && !id);
        const selected = key ? id === state.trail[1]?.id && Boolean(id) : state.folder.id === state.collection.root.id;
        if (selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
      }
      return;
    }
    for (const button of byId('gd-rail').querySelectorAll<HTMLElement>('[data-view]')) {
      if (button.dataset.view === state.view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
  }

  function clearSearch() {
    state.search = '';
    query.value = '';
  }

  function reset(folder: Entry) {
    clearSearch();
    state.view = '';
    state.folder = folder;
    state.trail = [folder];
    syncRail();
  }

  function refresh() { closeDetail(); void load(); }

  function enter(file: Pick<Entry, 'id' | 'name'>) {
    clearSearch();
    state.view = '';
    const index = state.trail.findIndex(part => part.id === file.id);
    state.folder = { id: file.id, name: file.name };
    state.trail = [...(index === -1 ? state.trail : state.trail.slice(0, index)), state.folder];
    refresh();
  }

  function navigate(index: number) {
    const folder = state.trail[index];
    if (!folder) return;
    state.trail = state.trail.slice(0, index + 1);
    state.folder = folder;
    clearSearch();
    refresh();
  }

  function parts() {
    if (state.search) {
      const result = { name: 'Resultados para “' + state.search + '”' };
      return state.collection ? [...state.trail, result] : [result];
    }
    if (state.view) return [{ name: isView(state.view) ? viewNames[state.view] : 'Drive' }];
    return state.trail;
  }

  function bind() {
    const settings = { signal: events.signal };
    byId('gd-rail').addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('[data-view], [data-collection]');
      if (!target) return;
      if (state.collection) {
        const key = target.dataset.collection ?? '';
        const entry = key ? state.collection.children.get(key) : state.collection.root;
        if (!entry) return;
        state.trail = [state.collection.root];
        enter(entry);
      } else {
        const value = target.dataset.view;
        if (value === '') reset(root);
        else if (value && isView(value)) { state.view = value; clearSearch(); syncRail(); }
        else return;
        refresh();
      }
    }, settings);
    byId('gd-search').addEventListener('submit', event => {
      event.preventDefault();
      state.search = query.value.trim();
      refresh();
    }, settings);
    query.addEventListener('input', () => {
      if (!query.value && state.search) { state.search = ''; void load(); }
    }, settings);
    byId('gd-kinds').addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('[data-kind]');
      if (!target || target.dataset.kind === undefined) return;
      state.kind = target.dataset.kind;
      for (const chip of byId('gd-kinds').children) chip.setAttribute('aria-pressed', String(chip === target));
      void load();
    }, settings);
  }

  return { bind, reset, enter, navigate, parts, syncRail, dispose() { events.abort(); } };
}
