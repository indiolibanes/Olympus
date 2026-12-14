import { category, maxBytes, projectFolder, validName } from './catalog.ts';

type Provider = 'gpt' | 'claude';
export type Artifact = { provider: Provider; id: string; name: string; size: number };
export type Receiver = (asset: Artifact | null, read: () => Promise<File>, project?: string | null) => Promise<Receipt | null>;

// The caller supplies metadata obtained from its authorized provider adapter.
// A filename, user attachment, or arbitrary URL is never a generation signal.
export function fromGpt(file: {
  library_file_id: string; kind: string; name: string; size_bytes: number;
  model_generated: boolean; surface: string; is_shared?: boolean;
}): Artifact | null {
  return file.surface === 'library' && file.kind === 'file' && file.model_generated === true && !file.is_shared
    ? { provider: 'gpt', id: file.library_file_id, name: file.name, size: file.size_bytes } : null;
}

export function fromClaude(outputIds: ReadonlySet<string>, file: {
  id: string; filename: string; size_bytes: number; downloadable?: boolean;
}): Artifact | null {
  return file.downloadable === true && outputIds.has(file.id)
    ? { provider: 'claude', id: file.id, name: file.filename, size: file.size_bytes } : null;
}

type Remote = { id: string; size: number };
type Transfer = { file?: Remote; offset?: number };
export interface Receipt {
  id: string;
  owner: string;
  name: string;
  provider: Provider;
  project?: string;
  category: ReturnType<typeof category>;
  size: number;
  state: 'pending' | 'sent';
  reservation?: string;
  ticket?: string;
  chunkSize?: number;
  remoteId?: string;
}
export interface Journal {
  get(owner: string, id: string): Promise<Receipt | undefined>;
  put(receipt: Receipt): Promise<unknown>;
}
export interface ArchiveTransport {
  reserve(file: File, project: string): Promise<string>;
  start(reservation: string): Promise<{ file?: Remote; ticket?: string; chunkSize?: number }>;
  chunk(ticket: string, range: string, body?: Blob): Promise<Transfer>;
}

export function automaticArchive(
  owner: string,
  journal: Journal,
  lock: <T>(key: string, run: () => Promise<T>) => Promise<T>,
  transport: ArchiveTransport,
  update: (receipt: Receipt) => void = () => {},
) {
  const receive: Receiver = async (asset, read, project) => {
    if (!asset) return null;
    if (!asset.id || asset.id.length > 300 || !validName(asset.name) ||
        !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > maxBytes)
      throw new Error('O arquivo gerado não atende aos limites de envio da RHEA.');
    const id = JSON.stringify([asset.provider, asset.id]);
    return lock(JSON.stringify([owner, id]), async () => {
      const previous = await journal.get(owner, id);
      if (previous?.state === 'sent') return previous;
      if (previous && (previous.name !== asset.name || previous.size !== asset.size))
        throw new Error('Os dados do arquivo mudaram durante o envio.');
      const receipt: Receipt = previous ?? {
        id, owner, provider: asset.provider, name: asset.name, category: category(asset.name), project: projectFolder(project),
        size: asset.size, state: 'pending',
      };
      // Keep the original destination when reattempting a pending job. Older
      // reservations already point to their destination and remain valid.
      receipt.project ??= projectFolder(project);
      const save = async () => { await journal.put({ ...receipt }); update({ ...receipt }); };
      const finish = async (file: Remote) => {
        if (!file.id || file.size !== asset.size) throw new Error('O Drive retornou um arquivo divergente.');
        const done: Receipt = {
          id, owner, name: receipt.name, size: receipt.size, provider: receipt.provider,
          category: receipt.category, project: receipt.project, state: 'sent', remoteId: file.id,
        };
        await journal.put(done);
        update(done);
        return done;
      };

      let result: Transfer = { offset: 0 };
      if (receipt.ticket) {
        try { result = await transport.chunk(receipt.ticket, 'bytes */' + receipt.size); }
        catch (error) {
          if (!(error instanceof Error && 'code' in error && ['expired_upload', 'invalid_upload'].includes(String(error.code)))) throw error;
          delete receipt.ticket;
        }
        if (result.file) return finish(result.file);
      }

      const file = await read();
      if (file.name !== receipt.name || file.size !== receipt.size)
        throw new Error('O arquivo recebido diverge dos metadados da origem.');
      if (!receipt.reservation) {
        // Record the destination even if the first reservation attempt fails.
        await save();
        receipt.reservation = await transport.reserve(file, receipt.project);
        await save();
      }
      if (!receipt.ticket) {
        const started = await transport.start(receipt.reservation);
        if (started.file) return finish(started.file);
        if (!started.ticket) throw new Error('O Drive não abriu uma sessão de envio.');
        receipt.ticket = started.ticket;
        receipt.chunkSize = started.chunkSize;
        await save();
        result = { offset: 0 };
      }
      const chunkSize = receipt.chunkSize ?? 0;
      if (!Number.isInteger(chunkSize) || chunkSize < 256 * 1024 || chunkSize > 8 * 1024 ** 2 || chunkSize % (256 * 1024))
        throw new Error('O Drive retornou um tamanho de trecho inválido.');
      let offset = result.offset ?? -1;
      while (Number.isInteger(offset) && offset >= 0 && offset < file.size) {
        const end = Math.min(offset + chunkSize, file.size);
        result = await transport.chunk(receipt.ticket, `bytes ${offset}-${end - 1}/${file.size}`, file.slice(offset, end));
        if (result.file) return finish(result.file);
        if (result.offset === undefined || result.offset <= offset || result.offset > end) break;
        offset = result.offset;
      }
      throw new Error('O Drive ainda não confirmou o envio.');
    });
  };
  return receive;
}
