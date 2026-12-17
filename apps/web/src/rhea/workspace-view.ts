export type WorkspaceView = 'explorador' | 'assistente';

// A redirect takes priority even when an MCP request is present. Read session
// state only for the Drive return, never for an ordinary fragment change.
export function selectWorkspaceView(
  hash: string,
  search: string,
  hasPendingRequest: () => boolean,
): WorkspaceView | 'telegram' {
  if (hash === '#telegram') return 'telegram';
  const params = new URLSearchParams(search);
  if (params.has('mcp_request')) return 'assistente';
  if (hash === '#armazenamento' && params.get('drive') === 'connected' && hasPendingRequest()) {
    return 'assistente';
  }
  return hash === '#assistente' || hash === '#mcp-review' ? 'assistente' : 'explorador';
}
