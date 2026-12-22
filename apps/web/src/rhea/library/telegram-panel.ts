import { apiPath } from '../host.mjs';

const messages = {
  unconfigured: 'Ambiente de teste ainda não configurado.',
  ready: 'Ambiente de teste configurado. Verifique o bot e as permissões do canal.',
  verified: 'Bot e permissões verificados no canal de teste. A importação do histórico ainda não está ativa.',
  access_required: 'Entre no Olympus para verificar a conexão.',
  not_allowed: 'Esta conta não está autorizada a verificar o canal de teste.',
  review_channel: 'O Telegram não confirmou o canal privado configurado.',
  review_bot_permissions: 'Confira se o bot é administrador com as permissões mínimas, sem publicar, editar ou excluir mensagens.',
  review_owner: 'O Telegram não confirmou o proprietário configurado.',
  telegram_rejected: 'O Telegram recusou a verificação. Confira a configuração do bot e do canal.',
  rate_limited: 'O Telegram limitou as verificações. Aguarde antes de tentar novamente.',
  unavailable: 'A verificação está indisponível.',
};

type State = keyof typeof messages;
type Result = { state: State; retryAfter?: number };

function isState(value: unknown): value is State {
  return typeof value === 'string' && Object.hasOwn(messages, value);
}

async function request(method: 'GET' | 'POST'): Promise<Result> {
  try {
    const reply = await fetch(apiPath('telegram'), { method, cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
    if (reply.status === 401) return { state: 'access_required' };
    if (reply.status === 403) return { state: 'not_allowed' };
    if (!reply.headers.get('Content-Type')?.includes('application/json')) return { state: 'unconfigured' };
    const payload: unknown = await reply.json();
    if (!payload || typeof payload !== 'object' || !('state' in payload) || !isState(payload.state)) {
      return { state: 'unavailable' };
    }
    const retryAfter = 'retryAfter' in payload ? payload.retryAfter : undefined;
    return { state: payload.state, retryAfter: typeof retryAfter === 'number' ? retryAfter : undefined };
  } catch {
    return { state: 'unavailable' };
  }
}

function mount(status: HTMLElement, button: HTMLButtonElement) {
  function display({ state, retryAfter }: Result) {
    status.textContent = messages[state];
    button.disabled = state === 'rate_limited';
    if (button.disabled && retryAfter !== undefined &&
        Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 86_400) {
      status.textContent = 'O Telegram limitou as verificações. Tente novamente em ' + retryAfter + ' s.';
      setTimeout(() => { button.disabled = false; }, retryAfter * 1000);
    }
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Conferindo o canal no Telegram.';
    display(await request('POST'));
  });

  void request('GET').then(({ state }) => {
    button.hidden = state !== 'ready';
    display({ state });
  });
}

const status = document.getElementById('telegram-status');
const button = document.getElementById('telegram-check');
if (status && button instanceof HTMLButtonElement) mount(status, button);
