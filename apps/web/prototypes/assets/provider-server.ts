// Server-side only. The caller supplies per-provider credentials from its
// deployment environment, never from an assistant message or the browser.
import { maxBytes } from './catalog.ts';
import type { ClaudeFiles, OpenAiFiles } from './provider-api.ts';

const segment = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,300}$/.test(id)) throw new Error('Invalid provider file identifier');
  return id;
};

function provider(origin: string, headers: HeadersInit, fetcher: typeof fetch) {
  async function request(path: string) {
    const response = await fetcher(origin + path, { headers, redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new Error('Provider file request failed (' + response.status + ')');
    return response;
  }
  return {
    async metadata(path: string) { return (await request(path)).json(); },
    async file(path: string, name: string, expected: number) {
      if (!Number.isSafeInteger(expected) || expected <= 0 || expected > maxBytes)
        throw new Error('Provider file exceeds the RHEA upload limits');
      const response = await request(path);
      if (!response.body) throw new Error('Provider returned an empty response');
      let received = 0;
      const stream = response.body.pipeThrough(new TransformStream<Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > expected) controller.error(new Error('Provider sent more bytes than declared'));
          else controller.enqueue(chunk);
        },
      }));
      const blob = await new Response(stream, { headers: { 'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream' } }).blob();
      if (received !== expected) throw new Error('Provider file is incomplete');
      return new File([blob], name, { type: blob.type });
    },
  };
}

export function openAiOutputFiles(key: string, fetcher = fetch): OpenAiFiles {
  const client = provider('https://api.openai.com', { Authorization: 'Bearer ' + key }, fetcher);
  const path = (containerId: string, fileId: string) => '/v1/containers/' + segment(containerId) + '/files/' + segment(fileId);
  return {
    metadata: (containerId, fileId) => client.metadata(path(containerId, fileId)),
    read: (containerId, fileId, name, bytes) => client.file(path(containerId, fileId) + '/content', name, bytes),
  };
}

export function claudeOutputFiles(key: string, fetcher = fetch): ClaudeFiles {
  const client = provider('https://api.anthropic.com', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, fetcher);
  const path = (fileId: string) => '/v1/files/' + segment(fileId);
  return {
    metadata: fileId => client.metadata(path(fileId)),
    read: (fileId, name, bytes) => client.file(path(fileId) + '/content', name, bytes),
  };
}
