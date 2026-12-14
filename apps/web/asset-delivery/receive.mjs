import { automaticArchive, fromClaude } from '../prototypes/assets/automatic.ts';
import { claudeOutputFiles, openAiOutputFiles } from '../prototypes/assets/provider-server.ts';
import { folderType } from '../src/rhea/drive-files.mjs';
import { AssetDeliveryError, withAssetJournal } from './journal.mjs';

export const pilotLimit = 8 * 1024 * 1024;
const providerId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);

export async function verifyProducerFile(input, config, fetcher = fetch) {
  const { provider, fileId, containerId, project } = input ?? {};
  if (!['gpt', 'claude'].includes(provider) || !providerId(fileId) ||
      (provider === 'gpt' && !providerId(containerId)) ||
      (project != null && typeof project !== 'string')) {
    throw new AssetDeliveryError(400, 'Referência de arquivo gerado inválida.');
  }
  let identity;
  let getOutput;
  if (provider === 'gpt') {
    if (!config.openAiKey) throw new AssetDeliveryError(503, 'A integração OpenAI ainda não foi habilitada.');
    const source = openAiOutputFiles(config.openAiKey, fetcher);
    const id = 'openai:' + JSON.stringify([containerId, fileId]);
    identity = JSON.stringify([provider, id]);
    getOutput = async () => {
      const meta = await source.metadata(containerId, fileId);
      if (meta.id !== fileId || meta.container_id !== containerId || meta.source !== 'assistant')
        throw new AssetDeliveryError(403, 'O arquivo não foi gerado pelo assistente nesta execução.');
      const name = typeof meta.path === 'string' && meta.path.split('/').at(-1);
      if (!name) throw new AssetDeliveryError(502, 'A OpenAI não retornou um nome de arquivo.');
      return {
        artifact: { provider, id, name, size: meta.bytes },
        read: () => source.read(containerId, fileId, name, meta.bytes),
      };
    };
  } else {
    if (!config.claudeKey) throw new AssetDeliveryError(503, 'A integração Claude ainda não foi habilitada.');
    const source = claudeOutputFiles(config.claudeKey, fetcher);
    identity = JSON.stringify([provider, fileId]);
    getOutput = async () => {
      const meta = await source.metadata(fileId);
      // Claude's Files API marks only tool-generated files as downloadable.
      const artifact = fromClaude(new Set([fileId]), meta);
      if (!artifact) throw new AssetDeliveryError(403, 'O Claude não confirmou uma saída gerada para este arquivo.');
      return { artifact, read: () => source.read(fileId, artifact.name, artifact.size) };
    };
  }
  return { identity, getOutput, project };
}

async function getFolder(drive, parent, name) {
  const matches = await drive.matches(parent, name);
  if (matches.length > 1 || (matches[0] && matches[0].mimeType !== folderType)) {
    throw new AssetDeliveryError(409, 'Há mais de um destino ou um item incompatível para esta pasta.', 'asset_folder_conflict');
  }
  return matches[0]?.id ?? (await drive.createFolder(parent, name, crypto.randomUUID())).id;
}

export function scopedAssetDrive(drive) {
  return { ...drive, async authorize(id, directory) {
    const target = await drive.authorize(id, directory);
    const chain = target.chain.slice(1);
    if (chain.length !== (directory ? 2 : 3) || chain[0].name !== 'Assets' ||
        chain[0].mimeType !== folderType || chain[1].mimeType !== folderType) {
      throw new AssetDeliveryError(403, 'O envio deve ficar em Assets / projeto.');
    }
    await drive.checkAncestry(target);
    return target;
  } };
}

export async function deliverGeneratedAsset({ db, owner, provider, makeDrive }) {
  return withAssetJournal(db, owner, async journal => {
    const prior = await journal.get(owner, provider.identity);
    // A replay must not depend on a provider file still being downloadable.
    if (prior?.state === 'sent') return prior;
    const { artifact, read } = await provider.getOutput();
    if (!Number.isSafeInteger(artifact.size) || artifact.size < 1 || artifact.size > pilotLimit)
      throw new AssetDeliveryError(413, 'O piloto aceita arquivos de até 8 MiB.');

    const { drive, transport } = makeDrive(journal.assertLease);
    const archive = automaticArchive(owner, journal, (_key, execute) => execute(), {
      async reserve(file, project) {
        const root = await drive.root();
        if (!root) throw new AssetDeliveryError(409, 'A pasta de trabalho da RHEA precisa existir na conta vinculada.');
        const assets = await getFolder(drive, root.id, 'Assets');
        const parent = await getFolder(drive, assets, project);
        return transport.reserve(file, parent);
      },
      start: transport.start, chunk: transport.chunk,
    });
    return archive(artifact, read, provider.project);
  });
}
