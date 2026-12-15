// Sends only fixed OAuth outcome codes between same-origin tabs. Credentials
// for persistent sessions stay in D1.
const outcomes = [
  'connected', 'oauth_state', 'oauth_consent', 'oauth_client', 'oauth_redirect',
  'oauth_exchange', 'oauth_code', 'oauth_grant', 'oauth_request',
  'oauth_token_timeout', 'oauth_token_network', 'oauth_token_response', 'oauth_token_rejected', 'oauth_token_redirect',
  'oauth_scope', 'oauth_offline', 'oauth_link_changed', 'oauth_drive', 'erro',
] as const;

type Outcome = typeof outcomes[number];
const allowed: ReadonlySet<string> = new Set(outcomes);

function isOutcome(value: unknown): value is Outcome {
  return typeof value === 'string' && allowed.has(value);
}

type TabChannel = Pick<BroadcastChannel, 'addEventListener' | 'postMessage'> & Partial<Pick<BroadcastChannel, 'close'>>;

interface TabOptions {
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> & { location: Pick<Location, 'search'> };
  doc: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>;
  onReturn: (code: Outcome | null) => void;
  makeChannel?: (name: string) => TabChannel;
}

export function oauthReturnCode(search: unknown): Outcome | null {
  if (typeof search !== 'string') return null;
  const codes = new URLSearchParams(search).getAll('drive');
  const code = codes[0];
  return codes.length === 1 && isOutcome(code) ? code : null;
}

export function watchTab(
  channelName: string,
  { win, doc, onReturn, makeChannel = name => new BroadcastChannel(name) }: TabOptions,
): () => void {
  if (typeof onReturn !== 'function') throw new TypeError('onReturn must be a function');
  let channel: TabChannel | undefined;
  let closed = false;
  let lastFocus = 0;
  const notify = (code: Outcome | null, reason: 'focus' | 'channel') => {
    if (closed) return;
    if (reason === 'focus') {
      const current = Date.now();
      if (current - lastFocus < 750) return;
      lastFocus = current;
    }
    onReturn(code);
  };
  const onFocus = () => { if (!doc.hidden) notify(null, 'focus'); };
  win.addEventListener('focus', onFocus);
  doc.addEventListener('visibilitychange', onFocus);
  try {
    channel = makeChannel(channelName);
    channel.addEventListener('message', (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'oauth-return') return;
      if ('code' in data && isOutcome(data.code)) notify(data.code, 'channel');
    });
    const code = oauthReturnCode(win.location.search);
    if (code) channel.postMessage({ type: 'oauth-return', code });
  } catch {
    channel?.close?.();
    channel = undefined;
  }
  return () => {
    closed = true;
    win.removeEventListener('focus', onFocus);
    doc.removeEventListener('visibilitychange', onFocus);
    channel?.close?.();
  };
}
