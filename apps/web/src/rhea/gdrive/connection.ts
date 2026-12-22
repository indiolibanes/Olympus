import type { Collection, Entry } from './listing';

interface Session {
  configured: boolean;
  connected: boolean;
  account?: string | null;
  name?: string;
  listing?: { files?: Entry[]; next?: string; folder?: Entry } | null;
}

interface Scope {
  account: string;
  epoch: number;
}

interface Options {
  client: {
    account: string | null;
    session(signal: AbortSignal): Promise<Session>;
    disconnect(): Promise<unknown>;
  };
  findCollection?: (signal: AbortSignal) => Promise<Collection | undefined>;
  cancelListing(): void;
  setBusy(busy: boolean): void;
  showConsent(message: string, retry: boolean): void;
  showSession(session: Session, collection: Collection | null): Promise<void> | void;
  afterSession(): void;
  confirmDisconnect(): Promise<boolean>;
  failure(error: unknown): void;
}

const errorText = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível verificar a sessão do Drive.';

export function createDriveConnection(options: Options) {
  let epoch = 0;
  let pending: AbortController | undefined;
  let ready: Scope | null = null;
  let disposed = false;
  let disconnecting = false;

  function invalidate() {
    epoch++;
    ready = null;
    pending?.abort();
    pending = undefined;
    options.cancelListing();
  }

  function scope() {
    return !disposed && ready && ready.account === options.client.account ? ready : null;
  }

  function isCurrent(previous: Scope) {
    const current = scope();
    return current?.account === previous.account && current.epoch === previous.epoch;
  }

  function consent(message: string, retry = false) {
    if (disposed) return;
    invalidate();
    options.setBusy(false);
    options.showConsent(message, retry);
  }

  async function check() {
    if (disposed || disconnecting) return;
    invalidate();
    const request = pending = new AbortController();
    const { signal } = request;
    options.setBusy(true);
    try {
      const session = await options.client.session(signal);
      if (signal.aborted) return;
      if (!session.configured) {
        consent('O acesso completo ao Drive precisa ser configurado neste workspace.', true);
        return;
      }
      if (!session.connected) { consent(''); return; }

      let collection: Collection | null = null;
      if (options.findCollection) {
        const found = await options.findCollection(AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
        if (signal.aborted) return;
        if (!found) {
          consent('Não foi encontrada uma pasta Illusts com coleções de ilustrações. Confira a organização no Meu Drive.', true);
          return;
        }
        collection = found;
      }
      ready = session.account ? { account: session.account, epoch } : null;
      await options.showSession(session, collection);
      if (!signal.aborted) options.afterSession();
    } catch (error) {
      if (signal.aborted) return;
      const expired = error instanceof Error && 'status' in error && error.status === 401;
      consent(expired ? 'A sessão do Olympus expirou. Entre novamente para acessar o Meu Drive.' : errorText(error), true);
    } finally {
      if (pending === request) {
        pending = undefined;
        options.setBusy(false);
      }
    }
  }

  async function disconnect() {
    const previous = scope();
    if (!previous || disconnecting || !await options.confirmDisconnect()) return;
    if (!isCurrent(previous)) {
      if (!disposed) options.failure(new Error('A conta ou a sessão do Drive mudou.'));
      return;
    }
    disconnecting = true;
    invalidate();
    const attempt = epoch;
    const current = () => !disposed && epoch === attempt;
    options.setBusy(true);
    try {
      await options.client.disconnect();
      if (current()) consent('Acesso removido. Autorize de novo quando quiser.');
    } catch (error) {
      if (current()) {
        if (previous.account === options.client.account) ready = { account: previous.account, epoch };
        options.failure(error);
      }
    } finally {
      disconnecting = false;
      if (current()) options.setBusy(false);
    }
  }

  return {
    scope, isCurrent, check, consent, disconnect,
    dispose() { disposed = true; invalidate(); },
  };
}
