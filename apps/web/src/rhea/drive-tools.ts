export async function requestDrive(url: string, options?: RequestInit): Promise<Response> {
  const send = () => fetch(url, {
    ...options, headers: { Accept: 'application/json', ...options?.headers }, redirect: 'manual', cache: 'no-store',
  });
  let response: Response;
  try {
    response = await send();
    // Cloudflare can answer a burst of first requests with a bare 503. Reads are safe to ask once more;
    // a 503 that carries JSON is the API's own answer and is shown as it is.
    if (response.status === 503 && (options?.method ?? 'GET') === 'GET' && !options?.signal?.aborted &&
        !response.headers.get('Content-Type')?.includes('json')) {
      await new Promise(resolve => setTimeout(resolve, 800));
      response = await send();
    }
  } catch {
    throw new Error('Não foi possível alcançar a API do Olympus. Confira a conexão ou entre novamente no Olympus.');
  }
  if (response.type === 'opaqueredirect') throw Object.assign(new Error('Entre novamente no Olympus.'), { status: 401 });
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const fallback = response.status === 503
      ? 'HTTP 503 no Cloudflare. Confira o deploy e os logs das Functions.'
      : 'A API do Olympus respondeu com HTTP ' + response.status + '.';
    const payload = data && typeof data === 'object' ? data : {};
    const message = 'error' in payload && typeof payload.error === 'string' ? payload.error : '';
    const code = 'code' in payload ? payload.code : undefined;
    throw Object.assign(new Error(message || fallback), { status: response.status, code });
  }
  return response;
}

export function openOnDrive(file: { id: string }): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = 'editorial-action';
  link.textContent = 'Abrir no Drive ↗';
  link.href = 'https://drive.google.com/open?id=' + encodeURIComponent(file.id);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
