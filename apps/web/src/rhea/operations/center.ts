import {
  operationsRequest, recoverableStates, type Operation, type OperationCommand, type OperationOrigin,
  type OperationsOffset,
} from './client.mjs';

interface PublishedStatus {
  sources: {
    origin: 'primary' | 'backup' | 'optional';
    indexed: boolean;
    lastFullAt?: number;
    lastSyncAt?: number;
    historyPending?: boolean;
    needsFull?: boolean;
    paused?: boolean;
    sourceUnavailable?: boolean;
  }[];
  operations: {
    type: 'ingestion' | 'incremental' | 'registry';
    evidence?: string;
    origin: string;
    state: string;
    pages?: number;
    records?: number;
    expected?: number;
    updatedAt?: number;
    nextRunAt?: number;
    reason?: string;
  }[];
  synthetic?: boolean;
}

interface Row {
  element: HTMLLIElement;
  title: HTMLHeadingElement;
  content: HTMLParagraphElement;
  actions: HTMLDivElement;
  progress: HTMLProgressElement;
  view: HTMLButtonElement;
  results: HTMLOListElement;
  page: number;
  version?: number;
  runId?: string;
  storageView?: string;
  state?: Operation['state'];
}

const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
const errorCode = (error: unknown) => error instanceof Error ? error.message : '';
const storageLabels = {
  migration_not_authorized: 'earlier format, read-only until its upgrade is authorized',
  migration_pending: 'upgrade pending, read-only',
  migration_blocked: 'upgrade needs review, read-only',
  integrity_failed: 'integrity check failed, read-only',
  read_only: 'exported for rollback, read-only',
};
function mountOperationsCenter(root: HTMLElement) {
  function get<T extends HTMLElement>(selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error('Missing Operations Center element: ' + selector);
    return element;
  }

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const dialog = get<HTMLDialogElement>('dialog');
  const button = get<HTMLButtonElement>('[data-open]');
  const summary = get('[data-summary]');
  const list = get<HTMLUListElement>('[data-list]');
  const more = get<HTMLButtonElement>('[data-more]');
  const actions = get('.operations-actions');
  const collection = get('[data-published-operations]');
  const sourcesList = get<HTMLUListElement>('[data-published-sources]');
  document.addEventListener('rhea:published-collection-status', event => {
    if (!(event instanceof CustomEvent)) return;
    const { sources, operations, synthetic }: PublishedStatus = event.detail;
    if (synthetic) actions.hidden = true;
    collection.hidden = !sources.length;
    sourcesList.replaceChildren(...sources.map(source => {
      const li = document.createElement('li');
      const archive = { primary: 'Primary archive (A)', backup: 'Backup archive (B)', optional: 'Optional origin (C)' };
      li.textContent = [archive[source.origin],
        source.indexed ? 'Published' : 'Not indexed',
        source.lastFullAt && 'Full traversal: ' + new Date(source.lastFullAt).toLocaleString('en'),
        source.lastSyncAt && 'Incremental synchronization: ' + new Date(source.lastSyncAt).toLocaleString('en'),
        source.historyPending && 'Registry reconciliation pending',
        source.needsFull && 'Full reconciliation needed',
        source.paused && 'Index paused', source.sourceUnavailable && 'Source unavailable',
      ].filter(Boolean).join(' · ');
      return li;
    }), ...operations.map(operation => {
      const li = document.createElement('li');
      const kind = { ingestion: operation.evidence === 'delta' ? 'Incremental ingestion' : 'Full ingestion',
        incremental: 'Reader synchronization', registry: 'Registry reconciliation' };
      li.textContent = [kind[operation.type], label(operation.origin), label(operation.state),
        operation.pages != null && operation.pages + ' pages',
        operation.records != null && operation.records + (operation.expected != null ? ' of ' + operation.expected : '') + ' records',
        operation.updatedAt && 'Updated ' + new Date(operation.updatedAt).toLocaleString('en'),
        operation.nextRunAt && 'Next attempt ' + new Date(operation.nextRunAt).toLocaleString('en'),
        operation.reason && label(operation.reason)].filter(Boolean).join(' · ');
      return li;
    }));
  }, { signal });
  const nodes = new Map<string, Row>();
  const startKeys = new Map<OperationOrigin, string>();
  let timer: number | undefined;
  let request: AbortController | undefined;
  let reads = new AbortController();
  let next: OperationsOffset | null = null;
  let opener: HTMLElement | null = null;
  let suspended = false;
  let changing = false;
  let expanded = false;

  function stopReads() {
    window.clearTimeout(timer);
    request?.abort();
    cancelDialogReads();
  }

  function cancelDialogReads() {
    reads.abort();
    reads = new AbortController();
    more.disabled = false;
    for (const row of nodes.values()) row.view.disabled = false;
  }

  const current = (read: AbortSignal) => !read.aborted && !suspended && !document.hidden && dialog.open;

  function card(operation: Operation) {
    let row = nodes.get(operation.id);
    if (row && row.version === operation.version) return row.element;
    if (!row) {
      const element = document.createElement('li');
      const title = document.createElement('h3');
      const details = document.createElement('details');
      const toggle = document.createElement('summary');
      toggle.textContent = 'View details';
      const content = document.createElement('p');
      const results = document.createElement('ol');
      results.setAttribute('aria-label', 'Stored inventory results');
      const view = document.createElement('button');
      view.type = 'button';
      view.textContent = 'View results';
      const progress = document.createElement('progress');
      progress.setAttribute('aria-label', 'Inventory in progress');
      const actions = document.createElement('div');
      actions.className = 'operation-buttons';
      details.append(toggle, content, view, results);
      element.append(title, progress, details, actions);
      row = { element, title, content, actions, progress, view, results, page: 0 };
      nodes.set(operation.id, row);
    }
    // Loaded pages stay valid while the run and its storage view are unchanged (a segmented reader keeps page
    // indexes stable while it appends); otherwise they are reloaded from the first page.
    if (row.runId !== operation.runId || row.storageView !== operation.view ||
        (!operation.view && operation.state === 'completed' && row.state !== 'completed')) {
      row.page = 0;
      row.results.replaceChildren();
    }
    row.version = operation.version;
    row.runId = operation.runId;
    row.storageView = operation.view;
    row.state = operation.state;
    row.view.hidden = row.page >= operation.pages;
    row.view.textContent = row.page ? 'Show more results' : 'View results';
    const currentRow = row;
    row.view.onclick = () => void showResults(currentRow, operation);
    row.title.textContent = (operation.topicId === undefined ? label(operation.origin) + ' topic inventory' : 'Topic inventory') +
      ' · ' + label(operation.state);
    row.progress.hidden = operation.state !== 'running';
    row.content.textContent = [
      'Telegram', operation.prior && ('Previous confirmed inventory: ' + operation.prior.count + ' records'),
      operation.topicId !== undefined && 'Topic ' + operation.topicId,
      operation.processed + ' records', 'Coverage: ' + label(operation.coverage),
      'Updated ' + new Date(operation.updatedAt).toLocaleString(),
      operation.reason && label(operation.reason),
      operation.storage && operation.storage.status !== 'ok' && 'Storage: ' + storageLabels[operation.storage.status],
      operation.waitUntil && 'Next attempt ' + new Date(operation.waitUntil).toLocaleTimeString(),
    ].filter(Boolean).join(' · ');
    const focused = document.activeElement;
    const active = focused instanceof HTMLElement && row.actions.contains(focused) ? focused.dataset.action : undefined;
    row.actions.replaceChildren(...operation.actions.map(action => {
      const control = document.createElement('button');
      control.type = 'button';
      control.dataset.action = action;
      control.textContent = label(action);
      control.onclick = () => void change(control, { action, id: operation.id, runId: operation.runId });
      return control;
    }));
    if (active) (row.actions.querySelector<HTMLButtonElement>('[data-action="' + active + '"]') ??
      row.element.querySelector('summary'))?.focus();
    return row.element;
  }

  async function showResults(row: Row, operation: Operation) {
    const read = reads.signal;
    if (!current(read) || row.view.disabled) return;
    row.view.disabled = true;
    try {
      const { page, operation: snapshot } = await operationsRequest({ query: { id: operation.id, runId: operation.runId, page: row.page,
        ...(operation.view && { view: operation.view }) }, signal: read });
      if (!current(read)) return;
      if (row.runId !== operation.runId || (operation.view ? row.storageView !== operation.view || snapshot.view !== operation.view :
        row.version !== operation.version || snapshot.version !== operation.version)) {
        await update();
        return;
      }
      function resultLine(text: string) {
        const result = document.createElement('li');
        result.textContent = text;
        if (operation.prior) result.prepend(row.page < operation.prior.pages ? 'Previously confirmed · ' : 'Current traversal · ');
        return result;
      }
      if (page.state === 'forum_page') {
        for (const item of page.forum.posts) {
          row.results.append(resultLine(item.filename ?? item.heading ?? label(item.kind) + ' ' + item.id));
        }
      } else {
        for (const item of page.forum.topics) {
          const result = resultLine(item.title);
          if (operation.origin === 'primary') {
            const start = document.createElement('button');
            start.type = 'button';
            start.textContent = 'Scan publications';
            start.setAttribute('aria-label', 'Scan publications in ' + item.title);
            start.onclick = () => void change(start, { action: 'start', origin: 'primary', topicId: item.id,
              key: crypto.randomUUID() });
            result.append(' ', start);
          }
          row.results.append(result);
        }
      }
      row.page++;
      if (!row.results.children.length && operation.state === 'completed' && operation.coverage === 'empty') {
        const result = document.createElement('li');
        result.textContent = 'No records in this verified scope.';
        row.results.append(result);
      }
      row.view.textContent = 'Show more results';
      row.view.hidden = row.page >= operation.pages;
    } catch (error) {
      if (!current(read)) return;
      // Refresh whenever the reader reports that the stored view has changed.
      if (errorCode(error) === 'conflict') {
        await update();
        if (current(read)) summary.textContent = 'The results changed. Showing the current results from the first page.';
        return;
      }
      summary.textContent = 'Stored results could not be loaded.';
    } finally {
      if (!read.aborted) row.view.disabled = false;
    }
  }

  async function change(control: HTMLButtonElement, command: OperationCommand) {
    if (changing || suspended || !dialog.open) return;
    changing = true;
    control.disabled = true;
    request?.abort();
    const read = reads.signal;
    try {
      // A committed command can survive pagehide. Only its UI effects are scoped to the current dialog.
      await operationsRequest({ command });
      if (command.action === 'start') startKeys.delete(command.origin);
      if (current(read)) summary.textContent = 'Operation updated.';
    } catch (error) {
      const messages: Record<string, string> = {
        conflict: 'Another tab updated the operation. Try again.',
        capacity: 'Operation storage is full. Stored results need a retention decision before new scans.',
        rate_limited: 'Too many actions in a minute. Wait and try again.',
      };
      if (current(read)) summary.textContent = messages[errorCode(error)] ?? 'The reader could not apply this action.';

    } finally {
      control.disabled = false;
      changing = false;
      expanded = false;
      void update();
    }
  }

  function render(operations: Operation[], append = false) {
    const ordered: Element[] = operations.map(card);
    if (!append) {
      for (const child of [...list.children]) {
        if (!ordered.includes(child)) child.remove();
      }
    }
    for (const [index, element] of ordered.entries()) {
      if (append) {
        if (!list.contains(element)) list.append(element);
      } else if (list.children[index] !== element) {
        const focus = document.activeElement;
        const movingFocus = focus instanceof HTMLElement && element.contains(focus);
        list.insertBefore(element, list.children[index] ?? null);
        if (movingFocus) focus.focus();
      }
    }
  }

  async function update() {
    window.clearTimeout(timer);
    if (document.hidden || suspended || changing) return;
    // The legacy workspace entry is leaving for the Library on load.
    if (location.hash === '#telegram' && document.querySelector('[data-rhea-view]')) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    let interval = 60_000;
    try {
      const { active, operations, next: offset } = await operationsRequest({ signal: controller.signal });
      if (request !== controller || controller.signal.aborted) return;
      button.textContent = active ? 'Operações (' + active + ')' : 'Operações';
      if (dialog.open) {
        const waiting = operations.filter(row => row.state.startsWith('waiting_')).length;
        const recoverable = operations.filter(row => recoverableStates.has(row.state)).length;
        const failed = operations.filter(row => row.state === 'failed').length;
        summary.textContent = operations.length ? [active + ' active', waiting + ' waiting', recoverable + ' recoverable',
          failed + ' failed'].join(' · ') : 'No recent operations.';
        if (!expanded) {
          render(operations);
          next = offset;
        } else {
          // Keep the first page current while the user reads older results.
          for (const [index, row] of operations.entries()) {
            const element = card(row);
            if (list.children[index] !== element) list.insertBefore(element, list.children[index] ?? null);
          }
        }
        more.hidden = next === null;
      }
      interval = active ? (dialog.open ? 3500 : 15_000) : dialog.open ? 30_000 : 0;
    } catch (error) {
      if (request !== controller || controller.signal.aborted) return;
      // A reader without /v1/operations (an older deployment) answers invalid_request: hide the center and stop
      // asking, so a staged rollout never shows a control that cannot work.
      if (errorCode(error) === 'unsupported_reader') {
        if (!collection.hidden) {
          actions.hidden = true;
          if (dialog.open) summary.textContent = 'Inventory controls are unavailable on this reader.';
        } else {
          root.hidden = true;
          if (dialog.open) dialog.close();
        }
        interval = 0;
        return;
      }
      if (!controller.signal.aborted && dialog.open) summary.textContent = 'The operation list is temporarily unavailable.';
      interval = dialog.open ? 15_000 : 0;
    } finally {
      if (request === controller && !controller.signal.aborted && interval && !document.hidden && !suspended) {
        timer = window.setTimeout(update, interval);
      }
    }
  }

  button.addEventListener('click', () => {
    if (suspended || dialog.open) return;
    cancelDialogReads();
    const focused = document.activeElement;
    opener = focused instanceof HTMLElement ? focused : null;
    dialog.showModal();
    expanded = false;
    void update();
  }, { signal });
  get('[data-close]').addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    cancelDialogReads();
    (opener?.isConnected && opener !== document.body ? opener : button).focus();
    void update();
  }, { signal });
  for (const control of root.querySelectorAll<HTMLButtonElement>('[data-start]')) {
    control.addEventListener('click', () => {
      const origin = control.dataset.start;
      if (origin !== 'primary' && origin !== 'backup') return;
      const key = startKeys.get(origin) ?? crypto.randomUUID();
      startKeys.set(origin, key);
      void change(control, { action: 'start', origin, key });
    }, { signal });
  }
  more.addEventListener('click', async () => {
    const read = reads.signal;
    if (!current(read) || next === null || more.disabled) return;
    more.disabled = true;
    try {
      const data = await operationsRequest({ query: { offset: next }, signal: read });
      if (!current(read)) return;
      expanded = true;
      render(data.operations, true);
      next = data.next;
      more.hidden = next === null;
    } catch {
      if (current(read)) summary.textContent = 'Older operations could not be loaded.';
    } finally {
      if (!read.aborted) more.disabled = false;
    }
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopReads();
    else void update();
  }, { signal });
  window.addEventListener('pagehide', event => {
    suspended = true;
    stopReads();
    if (!event.persisted) lifetime.abort();
  }, { signal });
  window.addEventListener('pageshow', () => {
    suspended = false;
    void update();
  }, { signal });
}

for (const root of document.querySelectorAll<HTMLElement>('[data-operations-center]')) {
  mountOperationsCenter(root);
}
