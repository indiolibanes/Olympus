import { byId, mountMcpPanel, type AssistantServices } from './mcp-panel';

const names: Record<string, string> = { gpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', antigravity: 'Antigravity' };

export function mountAssistantConnect(services: AssistantServices) {
  const endpoint = byId<HTMLInputElement>('mcp-endpoint');
  const form = byId<HTMLFormElement>('mcp-provision');
  const clients = byId<HTMLSelectElement>('mcp-client');
  const status = byId('mcp-copy-status');

  // Each button prepares the OAuth connection for that assistant in this browser.
  for (const button of document.querySelectorAll<HTMLButtonElement>('#assistant-brand-tabs button[data-provider]')) {
    button.addEventListener('click', async () => {
      const name = names[button.dataset.provider ?? ''] ?? '';
      const client = [...clients.options].find(option => option.dataset.provider === button.dataset.provider);
      if (!client) {
        status.textContent = name + ' ainda não está disponível.';
        return;
      }
      status.textContent = '';
      clients.value = client.value;
      (form.elements.namedItem('label') as HTMLInputElement).value = name;
      form.requestSubmit();
      // Antigravity has no connector screen for a pre-registered client: hand over its mcp_config.json entry.
      if (button.dataset.provider === 'antigravity' && endpoint.value) {
        const config = { mcpServers: { olympus: { serverUrl: endpoint.value, oauth: { clientId: client.value } } } };
        try {
          await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
          status.textContent = 'Configuração do Antigravity copiada: cole em mcp_config.json.';
        } catch {
          status.textContent = JSON.stringify(config);
        }
      }
    });
  }
  byId('mcp-copy-url').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(endpoint.value);
      status.textContent = endpoint.value ? 'URL copiada.' : 'URL ainda indisponível.';
    } catch {
      status.textContent = endpoint.value;
    }
  });
  mountMcpPanel(services);
}
