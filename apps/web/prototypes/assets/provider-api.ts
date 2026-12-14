import { fromClaude, type Artifact, type Receiver } from './automatic.ts';

// Executed by the producer that already owns the authenticated API run.
// Metadata and content are fetched by provider IDs using its official client.
type OpenAiCitation = { type: string; container_id?: string; file_id?: string; filename?: string };
type OpenAiRun = { status: string; output: {
  type: string;
  role?: string;
  content?: { type: string; annotations?: OpenAiCitation[] }[];
}[] };
export type OpenAiFiles = {
  metadata(containerId: string, fileId: string): Promise<{ id: string; container_id: string; source: string; bytes: number; path?: string }>;
  read(containerId: string, fileId: string, name: string, bytes: number): Promise<File>;
};

type ClaudeRun = { role: string; content: {
  type: string;
  content?: { type: string; return_code?: number; content?: { type: string; file_id?: string }[] };
}[] };
export type ClaudeFiles = {
  metadata(fileId: string): Promise<{ id: string; filename: string; size_bytes: number; downloadable?: boolean }>;
  read(fileId: string, name: string, bytes: number): Promise<File>;
};

type Outcome = { id: string; result: PromiseSettledResult<Awaited<ReturnType<Receiver>>> };

async function deliver(ids: Iterable<string>, send: (id: string) => ReturnType<Receiver>): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  // Process one file at a time to keep large output batches out of memory.
  for (const id of ids) {
    try { outcomes.push({ id, result: { status: 'fulfilled', value: await send(id) } }); }
    catch (reason) { outcomes.push({ id, result: { status: 'rejected', reason } }); }
  }
  return outcomes;
}

export function receiveOpenAi(response: OpenAiRun, files: OpenAiFiles, receive: Receiver, project?: string) {
  const citations = new Map<string, { containerId: string; fileId: string; name: string }>();
  if (response.status === 'completed') {
    for (const message of response.output.filter(row => row.type === 'message' && row.role === 'assistant')) {
      for (const part of (message.content ?? []).filter(row => row.type === 'output_text')) {
        for (const citation of part.annotations ?? []) {
          const { type, container_id: containerId, file_id: fileId, filename: name } = citation;
          if (type === 'container_file_citation' && containerId && fileId && name)
            citations.set(JSON.stringify([containerId, fileId]), { containerId, fileId, name });
        }
      }
    }
  }
  return deliver(citations.keys(), async id => {
    const { containerId, fileId, name } = citations.get(id)!;
    const metadata = await files.metadata(containerId, fileId);
    if (metadata.id !== fileId || metadata.container_id !== containerId || metadata.source !== 'assistant') return null;
    const artifact: Artifact = { provider: 'gpt', id: 'openai:' + id, name, size: metadata.bytes };
    return receive(artifact, () => files.read(containerId, fileId, name, metadata.bytes), project);
  });
}

export function receiveClaude(message: ClaudeRun, files: ClaudeFiles, receive: Receiver, project?: string) {
  const ids = new Set<string>();
  if (message.role === 'assistant') {
    for (const block of message.content) {
      if (block.type !== 'bash_code_execution_tool_result' || block.content?.type !== 'bash_code_execution_result' || block.content.return_code !== 0) continue;
      for (const result of block.content.content ?? []) {
        if (result.type === 'bash_code_execution_output' && result.file_id) ids.add(result.file_id);
      }
    }
  }
  return deliver(ids, async id => {
    const metadata = await files.metadata(id);
    if (metadata.id !== id) return null;
    const artifact = fromClaude(ids, metadata);
    if (!artifact) return null;
    return receive(artifact, () => files.read(id, artifact.name, artifact.size), project);
  });
}
