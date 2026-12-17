import type { Client, Entry, ListingState } from './listing';

type Answer = string | true | null;

interface Dependencies {
  root: Entry;
  state: Pick<ListingState, 'collection'>;
  client: Client;
  byId(id: 'gd-dialog'): HTMLDialogElement;
  byId(id: 'gd-dialog-field'): HTMLInputElement;
  byId(id: 'gd-dialog-confirm'): HTMLButtonElement;
  byId(id: string): HTMLElement;
  element(tag: string, className?: string, text?: string): HTMLElement;
  button(label: string, handler: () => void, className?: string): HTMLButtonElement;
  fileIcon(kind: 'folder'): Node;
  isFolder(item: Entry): boolean;
  collectionFiles(files: Entry[], parent: string): Entry[];
}

export function createDialogs({
  root, state, client, byId, element, button, fileIcon, isFolder, collectionFiles,
}: Dependencies) {
  function ask({ title, note = '', name, confirm = 'Confirmar', body, danger = false, signal }: {
    title: string; note?: string; name?: string; confirm?: string; body?: Node; danger?: boolean; signal?: AbortSignal;
  }) {
    if (signal?.aborted) return Promise.resolve<Answer>(null);
    const dialog = byId('gd-dialog');
    const field = byId('gd-dialog-field');
    const slot = byId('gd-dialog-body');
    const ok = byId('gd-dialog-confirm');
    byId('gd-dialog-title').textContent = title;
    byId('gd-dialog-note').textContent = note;
    byId('gd-dialog-note').hidden = !note;
    field.hidden = name === undefined;
    field.value = name ?? '';
    slot.replaceChildren(...(body ? [body] : []));
    ok.textContent = confirm;
    ok.classList.toggle('gd-yellow', danger);
    const opener = document.activeElement;
    return new Promise<Answer>(resolve => {
      const finish = (value: Answer) => {
        signal?.removeEventListener('abort', cancel);
        dialog.removeEventListener('close', closed);
        byId('gd-dialog-cancel').removeEventListener('click', cancel);
        byId('gd-dialog-form').removeEventListener('submit', submit);
        if (dialog.open) dialog.close();
        if (!signal?.aborted && opener instanceof HTMLElement) opener.focus();
        resolve(value);
      };
      const closed = () => finish(null);
      const cancel = () => finish(null);
      const submit = (event: Event) => {
        event.preventDefault();
        const value = name === undefined ? true : field.value.trim();
        if (name !== undefined && !value) { field.focus(); return; }
        finish(value);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      dialog.addEventListener('close', closed);
      byId('gd-dialog-cancel').addEventListener('click', cancel);
      byId('gd-dialog-form').addEventListener('submit', submit);
      dialog.showModal();
      if (name !== undefined) { field.focus(); field.select(); } else ok.focus();
    });
  }

  // A small folder navigator: pick where files go. Resolves to { id, name } or null.
  async function pickFolder(title: string, hidden: ReadonlySet<string> = new Set()): Promise<Entry | null> {
    const list = element('div', 'gd-picker');
    const here = element('p', 'meta');
    const start = state.collection?.root ?? root;
    const trail = [start];
    let location = start;
    let chosen: Entry | null = null;
    const body = element('div');
    const more = button('Mostrar mais pastas', () => void render(true));
    const confirmButton = byId('gd-dialog-confirm');
    let next = '';
    let listingId = 0;
    body.append(here, list, more);
    const render = async (append = false) => {
      const current = ++listingId;
      chosen = null;
      confirmButton.disabled = true;
      more.hidden = true;
      if (!append) list.replaceChildren(element('p', 'meta muted', 'Carregando pastas…'));
      try {
        const listing = await client.list({ folder: location.id, kind: 'folder', ...(append && { page: next }) });
        if (current !== listingId) return;
        location = { ...location, ...listing.folder };
        if (!state.collection || location.id !== start.id) chosen = location;
        confirmButton.disabled = !chosen;
        here.textContent = 'Destino: ' + location.name;
        if (!append) {
          list.replaceChildren();
          if (state.collection ? trail.length > 1 : location.parent) {
            list.append(button('↑ Subir um nível', () => {
              if (state.collection) { trail.pop(); location = trail.at(-1) ?? start; }
              else if (location.parent) location = { id: location.parent, name: '…' };
              void render();
            }, ''));
          }
        }
        for (const folder of collectionFiles(listing.files, location.id).filter(item => isFolder(item) && !hidden.has(item.id))) {
          const row = button(folder.name, () => { trail.push(folder); location = folder; void render(); }, '');
          row.prepend(fileIcon('folder'));
          list.append(row);
        }
        next = listing.next ?? '';
        more.hidden = !next;
        if (!list.children.length) list.append(element('p', 'meta muted', 'Nenhuma subpasta aqui.'));
      } catch (error) {
        if (current === listingId) list.replaceChildren(element('p', 'meta', error instanceof Error ? error.message : 'Falha ao listar pastas.'));
      }
    };
    const answer = ask({ title, note: 'Escolha a pasta e confirme.', confirm: 'Mover para cá', body });
    void render();
    const accepted = await answer;
    ++listingId;
    confirmButton.disabled = false;
    return accepted ? chosen : null;
  }

  return { ask, pickFolder };
}
