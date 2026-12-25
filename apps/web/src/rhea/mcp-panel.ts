export interface AssistantServices {
  host: { storage: string; tools?: string };
  json<T>(endpoint: string, options?: RequestInit): Promise<T>;
  request(endpoint: string, options?: RequestInit): Promise<Response>;
}

interface Grant {
  id: string;
  provider?: string;
  client?: string;
  scope: string;
  label?: string | null;
  active?: boolean;
  persistent?: boolean;
  previews?: boolean;
  expires: number;
  lastActivity?: number | null;
}

interface Client { id: string; label: string; provider: string; auth: string }
interface SecurityEvent { created: number; client?: string; action: string; result: string }
interface SecurityState {
  grants: Grant[];
  endpoint?: string;
  namespace?: string;
  clients?: Client[];
  events?: SecurityEvent[];
  mode?: string;
  drive?: string;
  configured?: boolean;
  subject?: string;
  identities?: string[];
  owner?: boolean;
  invites?: { actor: string; client: string; accepted: boolean }[];
  canRedeemInvite?: boolean;
  recentConnections?: number[];
}

interface Consent {
  proof: string;
  account?: string | null;
  label?: string | null;
  client?: string;
  redirectOrigin?: string;
  redirectPath?: string;
  canOrganize?: boolean;
  canPropose?: boolean;
  canUpload?: boolean;
  scope?: string;
}

interface Plan {
  id: string;
  client: string;
  action: string;
  state: string;
  payload: { source?: { name: string }; destination?: { path: string }; name?: string; size?: number };
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing Assistant element: ' + id);
  return element as T;
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const statusOf = (error: unknown) => error instanceof Error && 'status' in error ? error.status : undefined;

// The Private keeps `relay:*` grants and `relay_*` actions; RHEA uses `rhea:*`. Match the name after the prefix.
const hasScope = (item: Grant, scope: string) => item.scope.split(' ').some(value => value === 'rhea:' + scope || value === 'relay:' + scope);
const actionName = (action: string) => String(action).replace(/^(?:rhea|relay)_/, '');

const idPattern = /^[A-Za-z0-9_-]{43}$/;
const requestKey = 'rhea-mcp-request';
const body = (input: object): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });

export function mountMcpPanel({ host, json, request }: AssistantServices) {
  const panel = byId('mcp-review');
  const notice = byId('mcp-notice');
  const approval = byId('mcp-approval');
  const entries = byId('mcp-grants');
  const approve = byId<HTMLButtonElement>('mcp-approve');
  const deny = byId<HTMLButtonElement>('mcp-deny');
  const allowPropose = byId<HTMLButtonElement>('mcp-allow-propose');
  const allowOrganize = byId<HTMLButtonElement>('mcp-allow-organize');
  const allowUpload = byId<HTMLButtonElement>('mcp-allow-upload');
  const provision = byId<HTMLFormElement>('mcp-provision');
  const clientSelect = byId<HTMLSelectElement>('mcp-client');
  const inviteCode = byId<HTMLOutputElement>('mcp-invite-code');
  const createInvite = byId<HTMLFormElement>('mcp-invite-create');
  const redeemInvite = byId<HTMLFormElement>('mcp-invite-redeem');
  let id: string | null = null;
  let pending: Consent | null = null;
  let deciding = false;
  let revision = 0;
  let displayedRequest: string | null = null;
  let grants: Grant[] | null = null;
  let legacy = false;
  const provider = byId<HTMLSelectElement>('assistant-provider');
  const state = byId('assistant-mcp-state');
  const plans = byId('mcp-proposals');
  const planList = byId('mcp-proposal-list');
  const planStatus = byId('mcp-proposal-status');
  let planGeneration = 0;
  const labelKey = (id: string) => host.storage + '-mcp-label:' + id;
  const localLabel = (id: string) => { try { return localStorage.getItem(labelKey(id)) || ''; } catch { return ''; } };

  const names: Partial<Record<string, string>> = { gpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', antigravity: 'Antigravity' };
  const modes: Partial<Record<string, string>> = { private: 'Privado', invite: 'Convite', 'multi-user': 'Multiusuário' };
  const driveStates: Partial<Record<string, string>> = { connected: 'conectado', disconnected: 'desconectado', disabled: 'desabilitado',
    reauthorization_required: 'requer nova autorização Google', misconfigured: 'configuração incompleta',
    account_conflict: 'bloqueado por conflito de conta Google' };
  const date = (time: number) => new Date(time * 1000).toLocaleString('pt-BR');
  const item = (text: string) => Object.assign(document.createElement('li'), { textContent: text });
  const events: Partial<Record<string, string>> = { oauth_user_review: 'Consentimento', oauth_revoke: 'Revogação', oauth_revoke_all: 'Revogação da conta',
    oauth_revoke_global: 'Revogação da instância', oauth_refresh_replay: 'Reutilização de token de renovação',
    invite_created: 'Convite criado', invite_redeemed: 'Convite aceito', invite_revoked: 'Convite revogado',
    preview_allowed: 'Ilustrações liberadas', preview_removed: 'Ilustrações bloqueadas' };
  const outcomes: Partial<Record<string, string>> = { approved: 'aprovado', approved_organization: 'organização aprovada', approved_upload: 'envio aprovado', denied: 'recusado',
    revoked: 'revogado', started: 'iniciado', succeeded: 'concluído', partially_completed: 'conclusão parcial',
    refused_or_failed: 'recusado ou interrompido' };

  function renderSecurity(result: SecurityState, clients: Client[], securityEvents: SecurityEvent[]) {
    byId('mcp-policy').textContent = `Modo ${modes[result.mode ?? '']} · Drive persistente ${driveStates[result.drive ?? '']}` +
      (result.configured ? '' : ' · Política de acesso indisponível');
    byId('mcp-security-details').hidden = false;
    byId('mcp-identities').textContent = ['Sua identidade Access: ' + result.subject,
      result.identities?.length ? 'Identidades na configuração: ' + result.identities.join(', ') : ''].filter(Boolean).join(' · ');
    byId('mcp-events').replaceChildren(
      ...(result.recentConnections ?? []).map(time => item(date(time) + ' · Nova conexão MCP na instância')),
      ...securityEvents.map(event => item(
      [date(event.created), event.client, events[event.action] ?? event.action, outcomes[event.result]].filter(Boolean).join(' · '))));
    byId('mcp-revoke-all').hidden = !result.grants.length && !clients.length;
    byId('mcp-revoke-global').hidden = !result.owner;
    const selected = clientSelect.value;
    clientSelect.replaceChildren(...clients.map(client => {
        const option = new Option(
          [client.label, names[client.provider], client.id, client.auth].filter(Boolean).join(' · '), client.id);
        option.dataset.provider = client.provider ?? '';
        return option;
      }));
    if (clients.some(client => client.id === selected)) clientSelect.value = selected;
    provision.hidden = !clients.length;
    createInvite.hidden = !result.owner || result.mode !== 'invite' || !clients.length;
    redeemInvite.hidden = !result.canRedeemInvite;
    byId('mcp-invites').replaceChildren(...(result.invites ?? []).map(invite => {
      const row = item(invite.actor + ' · ' + invite.client + (invite.accepted ? ' · aceito' : ' · pendente'));
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'editorial-action',
        textContent: 'Revogar convite' });
      button.addEventListener('click', () => perform(async () => {
        await json('mcp-invite', body({ action: 'revoke', subject: invite.actor, client: invite.client }));
        inviteCode.value = '';
        await refresh('Convite revogado.');
      }));
      row.append(' ', button);
      return row;
    }));
  }

  async function perform(operation: () => Promise<void>) {
    try { await operation(); }
    catch (error) { notice.textContent = messageOf(error); }
  }

  provision.addEventListener('submit', event => {
    event.preventDefault();
    void perform(async () => {
      const { client, label } = Object.fromEntries(new FormData(provision));
      await request('mcp-start', body({ client, label }));
      clearRequest();
      const name = String(label || '') || 'o assistente';
      notice.textContent = 'Conexão preparada por 10 minutos. Agora inicie a autorização em ' + name + ', na conta desejada e neste navegador.';
      notice.scrollIntoView({ block: 'nearest' });
    });
  });

  createInvite.addEventListener('submit', event => {
    event.preventDefault();
    void perform(async () => {
      const subject = String(new FormData(createInvite).get('subject') ?? '').trim();
      const result = await json<{ code: string; expires: number }>('mcp-invite', body({ action: 'create', subject, client: clientSelect.value }));
      inviteCode.value = result.code;
      await refresh('Convite de leitura criado. Válido até ' + date(result.expires) + '.');
    });
  });
  redeemInvite.addEventListener('submit', event => {
    event.preventDefault();
    void perform(async () => {
      const code = String(new FormData(redeemInvite).get('code') ?? '').trim();
      const result = await json<{ accepted: boolean }>('mcp-invite', body({ action: 'redeem', code }));
      if (!result.accepted) throw new Error('Convite inválido, expirado ou já utilizado.');
      redeemInvite.reset();
      await refresh('Convite aceito. Prepare sua conexão usando seu Drive.');
    });
  });
  for (const [id, global] of [['mcp-revoke-all', false], ['mcp-revoke-global', true]] as const) {
    byId(id).addEventListener('click', () => {
      if (!window.confirm(global ? 'Revogar todas as autorizações MCP de todas as identidades desta instância?'
        : 'Revogar todas as autorizações MCP desta conta Olympus?')) return;
      void perform(async () => {
        await json('mcp-revoke-all', body({ confirmed: true, global }));
        clearRequest();
        await refresh('Autorizações MCP revogadas.');
      });
    });
  }

  function updateProvider() {
    const selected = grants?.filter(item => item.active && item.provider === provider.value) ?? [];
    state.textContent = !grants ? 'A autorização MCP pelo Olympus ainda está indisponível.' : !selected.length ? 'Sem autorização MCP nesta sessão.' :
      selected.some(item => hasScope(item, 'upload')) ? 'MCP autorizado · leitura, organização e envio até revogação.' :
      selected.some(item => hasScope(item, 'organize')) ? 'MCP autorizado · leitura e organização até revogação.' :
      selected.some(item => hasScope(item, 'propose')) ? 'MCP autorizado · leitura e propostas sujeitas à sua confirmação.' :
        'MCP autorizado · somente leitura.';
  }
  provider.addEventListener('change', updateProvider);

  const labels: Partial<Record<string, string>> = {
    create_folder: 'Criar pasta', rename_file: 'Renomear', move_file: 'Mover',
    trash_file: 'Mover para a lixeira', prepare_upload: 'Preparar destino de upload',
  };
  const states: Partial<Record<string, string>> = {
    PROPOSED: 'Aguardando revisão', USER_REVIEW: 'Pronta para confirmar',
    AUTHORIZED: 'Autorizada', EXECUTING: 'Em execução', VERIFIED: 'Verificada', FAILED: 'Falhou',
  };
  async function loadPlans() {
    const current = ++planGeneration;
    try {
      const result = await json<{ plans: Plan[] }>('mcp-plans');
      if (current !== planGeneration) return;
      plans.hidden = false;
      planList.replaceChildren();
      for (const plan of result.plans) {
        const row = document.createElement('li');
        row.className = 'rhea-upload-row';
        const title = document.createElement('strong');
        title.textContent = labels[actionName(plan.action)] + ' · ' + plan.client;
        const description = document.createElement('p');
        const { source, destination, name, size } = plan.payload;
        description.textContent = [source?.name, name, destination?.path, size ? size + ' bytes' : null].filter(Boolean).join(' → ');
        const status = document.createElement('p');
        status.textContent = states[plan.state] ?? plan.state;
        row.append(title, description, status);
        if (['PROPOSED', 'USER_REVIEW'].includes(plan.state)) {
          const step = document.createElement('button');
          step.type = 'button';
          step.className = 'editorial-action';
          step.textContent = plan.state === 'PROPOSED' ? 'Revisar esta proposta' :
            actionName(plan.action) === 'prepare_upload' ? 'Confirmar destino' : 'Confirmar alteração no Drive';
          step.addEventListener('click', async () => {
            step.disabled = true;
            try {
              if (plan.state === 'PROPOSED') {
                const result = await json<{ reviewed: boolean }>('mcp-plan-review', body({ id: plan.id }));
                if (!result.reviewed) throw new Error('A proposta expirou ou já foi revisada.');
                planStatus.textContent = 'Revise os detalhes antes de autorizar.';
              } else {
                const result = await json<{ result?: { preparationOnly: true; folderId: string } | { preparationOnly?: false } }>('mcp-plan-execute', body({ id: plan.id, confirmed: true }));
                if (result.result?.preparationOnly) {
                  const link = document.createElement('a');
                  link.href = '/olympus/arquivos?' + new URLSearchParams({ folder: result.result.folderId }) + '#explorador';
                  link.textContent = 'Abrir pasta e selecionar o arquivo';
                  planStatus.replaceChildren(document.createTextNode('Destino confirmado. '), link);
                } else {
                  planStatus.textContent = 'Alteração confirmada pelo Google Drive.';
                  window.dispatchEvent(new Event('rhea-explorer-reload'));
                }
              }
              await loadPlans();
            } catch (error) { planStatus.textContent = messageOf(error); step.disabled = false; }
          });
          row.append(step);
        }
        planList.append(row);
      }
      if (!result.plans.length && !planStatus.textContent) planStatus.textContent = 'Nenhuma proposta pendente nesta conta.';
    } catch (error) {
      if (current === planGeneration && !plans.hidden) planStatus.textContent = messageOf(error);
    }
  }
  byId('mcp-proposal-refresh').addEventListener('click', () => {
    planStatus.textContent = '';
    void loadPlans();
  });
  const initial = new URL(location.href);
  if (initial.searchParams.has('mcp_request')) {
    const value = initial.searchParams.get('mcp_request');
    if (value && idPattern.test(value)) {
      id = value;
      try { sessionStorage.setItem(requestKey, id); } catch { /* Keep it for this view only. */ }
    }
    initial.searchParams.delete('mcp_request');
    history.replaceState(history.state, '', initial.pathname + initial.search + initial.hash);
  } else {
    try { id = sessionStorage.getItem(requestKey); } catch { /* No stored request. */ }
  }
  function setReviewControls() {
    const ready = pending !== null && !deciding;
    approve.disabled = !ready || !pending?.account;
    allowPropose.disabled = allowOrganize.disabled = allowUpload.disabled = deny.disabled = !ready;
  }

  function clearRequest() {
    id = null;
    pending = null;
    setReviewControls();
    try { sessionStorage.removeItem(requestKey); } catch { /* The current view has already cleared it. */ }
    approval.hidden = true;
  }

  async function refresh(feedback = '') {
    const current = ++revision;
    const requestId = id;
    planGeneration++;
    pending = null;
    setReviewControls();
    try {
      const result = await json<SecurityState>('mcp-grants');
      if (current !== revision) return;
      panel.hidden = false;
      if (!Array.isArray(result.grants)) {
        throw new Error('A Central de segurança precisa da versão atual da API Olympus.');
      }
      legacy = !('clients' in result) && !('events' in result);
      if (!legacy && (!Array.isArray(result.clients) || !Array.isArray(result.events))) {
        throw new Error('A Central de segurança precisa da versão atual da API Olympus.');
      }
      // The original Private API returns only unrevoked, unexpired grants and no `active` field.
      grants = legacy ? result.grants.map(grant => ({ ...grant, active: true })) : result.grants;
      updateProvider();
      void loadPlans();
      const endpoint = byId<HTMLInputElement>('mcp-endpoint');
      const namespace = result.namespace === 'rhea' || result.namespace === 'relay' ? result.namespace : '';
      if (typeof result.endpoint === 'string' && (result.endpoint !== endpoint.value || endpoint.dataset.namespace !== namespace)) {
        endpoint.value = result.endpoint;
        endpoint.dataset.namespace = namespace;
        endpoint.dispatchEvent(new Event('change'));
      }
      notice.textContent = feedback || (legacy ? 'Esta instância usa a versão anterior da Central de segurança; alguns controles ainda não estão disponíveis.' :
        result.grants.length ? '' : 'Nenhum assistente autorizado nesta sessão.');
      if (legacy) {
        byId('mcp-policy').textContent = '';
        byId('mcp-security-details').hidden = provision.hidden = createInvite.hidden = redeemInvite.hidden = true;
        byId('mcp-revoke-all').hidden = byId('mcp-revoke-global').hidden = true;
      } else renderSecurity(result, result.clients ?? [], result.events ?? []);
      entries.replaceChildren();
      // One block per assistant, listing the devices or accounts it was authorized from.
      // Configured assistants show even without a connection, so a missing one is visible.
      const groups = new Map<string, HTMLUListElement>();
      const group = (name: string) => {
        let list = groups.get(name);
        if (list) return list;
        const block = document.createElement('li');
        block.className = 'mcp-agent';
        const header = document.createElement('div');
        header.className = 'mcp-agent-header';
        const title = document.createElement('h3');
        title.textContent = name;
        header.append(title);
        // The brand buttons above own the logos and the connect action; each block reuses both.
        const key = Object.keys(names).find(value => names[value] === name);
        const tab = key ? document.querySelector<HTMLButtonElement>(`#assistant-brand-tabs button[data-provider="${key}"]`) : null;
        const logo = tab?.querySelector('svg, img')?.cloneNode(true);
        if (logo) title.prepend(logo);
        if (tab && !legacy && result.clients?.some(client => client.provider === key)) {
          const connect = Object.assign(document.createElement('button'), { type: 'button', className: 'editorial-action', textContent: 'Conectar' });
          connect.setAttribute('aria-label', 'Conectar ' + name);
          connect.addEventListener('click', () => tab.click());
          header.append(connect);
        }
        list = document.createElement('ul');
        list.setAttribute('aria-label', 'Dispositivos conectados a ' + name);
        block.append(header, list);
        entries.append(block);
        groups.set(name, list);
        return list;
      };
      for (const key of ['gpt', 'claude', 'gemini', 'antigravity']) {
        if (result.clients?.some(client => client.provider === key) || grants.some(grant => grant.provider === key)) group(names[key] ?? key);
      }
      const totals = new Map();
      for (const grant of grants) {
        const providerName = names[grant.provider ?? ''] || grant.client || 'Assistente';
        const number = (totals.get(providerName) || 0) + 1;
        totals.set(providerName, number);
        const fallback = providerName + ' · conexão ' + number;
        const row = document.createElement('li');
        row.className = 'mcp-connection';
        const heading = document.createElement('strong');
        // A new connection is labeled with the assistant's name, which its block already shows.
        const serverLabel = grant.label === providerName ? '' : grant.label;
        // Names used to live in this browser only; one kept here is moved to the server so every device shows it.
        const kept = localLabel(grant.id);
        let chosen = kept || serverLabel || '';
        const saveName = async (value: string) => {
          await json('mcp-label', body({ id: grant.id, label: value }));
          try { localStorage.removeItem(labelKey(grant.id)); } catch { /* The server copy is the one shown. */ }
        };
        if (kept) void saveName(kept).catch(() => {});
        const displayName = () => chosen || fallback;
        heading.textContent = displayName();
        const details = document.createElement('p');
        details.className = 'meta';
        const permissions = hasScope(grant, 'upload') ? 'Leitura, organização e envio' : hasScope(grant, 'organize') ? 'Leitura e organização' : hasScope(grant, 'propose') ?
          'Leitura e propostas' : hasScope(grant, 'read') ? 'Somente leitura' : 'Permissões indisponíveis';
        details.textContent = [permissions, grant.previews ? 'Vê as ilustrações' : null,
          grant.active ? (grant.persistent ? 'Drive conectado' : 'Até ' + date(grant.expires)) : 'Inativa',
          grant.lastActivity ? 'Última atividade: ' + date(grant.lastActivity) : null].filter(Boolean).join(' · ');
        const form = document.createElement('form');
        form.className = 'mcp-connection-edit';
        form.hidden = true;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 60;
        input.placeholder = 'Ex.: Celular ou Chrome do computador';
        input.setAttribute('aria-label', 'Nome desta conexão');
        const save = document.createElement('button');
        save.type = 'submit';
        save.className = 'editorial-action';
        save.textContent = 'Salvar';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'editorial-action';
        cancel.textContent = 'Cancelar';
        cancel.addEventListener('click', () => { form.hidden = true; rename.focus(); });
        form.append(input, save, cancel);
        const actions = document.createElement('div');
        actions.className = 'rhea-controls';
        const rename = document.createElement('button');
        rename.type = 'button';
        rename.className = 'editorial-action';
        rename.textContent = 'Renomear';
        rename.setAttribute('aria-label', 'Renomear ' + displayName());
        rename.addEventListener('click', () => { input.value = chosen; form.hidden = false; input.focus(); });
        form.addEventListener('submit', async event => {
          event.preventDefault();
          const value = input.value.trim();
          save.disabled = true;
          try {
            try { await saveName(value); }
            catch (error) {
              if (!value) throw error;
              localStorage.setItem(labelKey(grant.id), value);
              notice.textContent = 'O nome ficou salvo neste navegador e será enviado aos outros aparelhos depois.';
            }
            chosen = value;
            heading.textContent = displayName();
            rename.setAttribute('aria-label', 'Renomear ' + displayName());
            revoke.setAttribute('aria-label', 'Revogar ' + displayName());
            form.hidden = true;
            rename.focus();
          } catch (error) { notice.textContent = messageOf(error); }
          finally { save.disabled = false; }
        });
        const revoke = document.createElement('button');
        revoke.className = 'editorial-action';
        revoke.type = 'button';
        revoke.textContent = 'Revogar';
        revoke.setAttribute('aria-label', 'Revogar ' + displayName());
        revoke.addEventListener('click', async () => {
          revoke.disabled = true;
          try { await json('mcp-unlink', body({ id: grant.id }));
            try { localStorage.removeItem(labelKey(grant.id)); } catch { /* Revocation already succeeded. */ }
            await refresh(); }
          catch (error) { notice.textContent = messageOf(error); revoke.disabled = false; }
        });
        actions.append(rename, revoke);
        if (grant.previews !== undefined && grant.active && grant.persistent) {
          const view = document.createElement('button');
          view.type = 'button';
          view.className = 'editorial-action';
          view.textContent = grant.previews ? 'Bloquear ilustrações' : 'Permitir ver ilustrações';
          view.setAttribute('aria-label', view.textContent + ' em ' + displayName());
          view.addEventListener('click', async () => {
            if (!grant.previews && !window.confirm('Permitir que ' + displayName() +
              ' liste a pasta Illusts e veja cópias reduzidas das imagens? Os originais não são enviados.')) return;
            view.disabled = true;
            try {
              await json('mcp-previews', body({ id: grant.id, allowed: !grant.previews }));
              await refresh(grant.previews ? 'Acesso às ilustrações bloqueado.' : 'Ilustrações liberadas. Atualize as ferramentas no assistente.');
            } catch (error) { notice.textContent = messageOf(error); view.disabled = false; }
          });
          actions.append(view);
        }
        row.append(heading, details, actions, form);
        group(providerName).append(row);
      }
      // Once the assistant blocks can connect, the separate row of brand buttons only repeats it.
      const brandTabs = document.getElementById('assistant-brand-tabs');
      if (brandTabs) brandTabs.hidden = entries.querySelector('.mcp-agent-header button') !== null;
      for (const list of groups.values()) {
        if (!list.children.length) list.append(Object.assign(item('Nenhum dispositivo conectado.'), { className: 'meta' }));
      }
      if (!requestId || id !== requestId) return;
      try {
        const result = await json<Consent>('mcp-review?' + new URLSearchParams({ id: requestId }));
        if (current !== revision || id !== requestId) return;
        pending = result;
        approval.hidden = false;
        setReviewControls();
        allowOrganize.hidden = !pending.canOrganize;
        allowPropose.hidden = !pending.canPropose;
        allowUpload.hidden = !pending.canUpload;
        const legacyPropose = legacy && String(pending.scope ?? '').split(' ').some(scope => /^(rhea|relay):propose$/.test(scope));
        approve.textContent = legacyPropose ? 'Autorizar leitura e propostas' : 'Autorizar leitura';
        if (displayedRequest !== id) {
          displayedRequest = id;
          approval.scrollIntoView({ block: 'nearest' });
        }
        byId('mcp-consent-text').textContent = [pending.label, pending.client].filter(Boolean).join(' · ') + ' (' + (pending.redirectOrigin ?? '') + (pending.redirectPath ?? '') + ') solicita, pela RHEA, ler nomes, metadados e trechos de texto de arquivos autorizados na pasta Olympus' +
          (pending.canPropose || legacyPropose ? ' e propor alterações para sua aprovação' : '') +
          (pending.account ? ' na conta ' + pending.account + '.' : '. Conecte sua conta na seção Google Drive.') +
          (pending.canOrganize ? ' Se permitir organização, o conector também poderá criar pastas e mover arquivos dentro da raiz até você revogar.' : '') +
          (pending.canUpload ? ' Se permitir o envio, ele também poderá gravar arquivos novos na pasta Assets, sem substituir os existentes.' : '') +
          ' O Hyperion, para leitura do Drive inteiro, exige uma autorização separada. Autorize somente se você acabou de iniciar esta conexão na conta desejada. O Olympus exibe o rótulo que você informou e não verifica a conta do assistente.';
      } catch (error) {
        if (current !== revision || id !== requestId) return;
        if (statusOf(error) !== 404) { notice.textContent = messageOf(error); return; }
        clearRequest();
        notice.textContent = 'O pedido do assistente chegou sem uma conexão preparada e foi descartado. Toque em Conectar no assistente desejado e só depois inicie a conexão nele, neste navegador.';
        notice.scrollIntoView({ block: 'nearest' });
      }
    } catch (error) {
      if (current !== revision) return;
      panel.hidden = false;
      planGeneration++;
      plans.hidden = true;
      approval.hidden = true;
      provision.hidden = true;
      createInvite.hidden = redeemInvite.hidden = byId('mcp-security-details').hidden = true;
      byId('mcp-revoke-all').hidden = byId('mcp-revoke-global').hidden = true;
      entries.replaceChildren();
      grants = null;
      const brandTabs = document.getElementById('assistant-brand-tabs');
      if (brandTabs) brandTabs.hidden = false;
      updateProvider();
      notice.textContent = messageOf(error);
    }
  }

  for (const [control, accepted, organize, propose, upload] of [[approve, true], [allowOrganize, true, true], [allowPropose, true, false, true],
    [allowUpload, true, false, false, true], [deny, false]] as const) {
    control.addEventListener('click', async () => {
      if (!id || !pending || deciding) return;
      const { proof } = pending;
      deciding = true;
      setReviewControls();
      try {
        const result = await json<{ callback: string }>('mcp-approve', body({ id, accepted, organize, propose, upload, proof }));
        clearRequest();
        location.assign(result.callback);
      } catch (error) {
        notice.textContent = messageOf(error);
        if (statusOf(error) === 409 || statusOf(error) === 404) void refresh();
      } finally {
        deciding = false;
        setReviewControls();
      }
    });
  }
  byId('mcp-refresh').addEventListener('click', () => void refresh());
  window.addEventListener('rhea-assistant-activated', () => void refresh());
  window.addEventListener('rhea-drive-changed', () => { if (!byId('assistente').hidden) void refresh(); });
  void refresh();
}
