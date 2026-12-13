export const groups = ['Prompts', 'Modelos 3D', 'Arquivos compactados', 'Imagens e vídeo', 'Documentos', 'Código', 'Outros'] as const;
export type Group = typeof groups[number];
export const maxBytes = 512 * 1024 ** 2;

export function category(name: string): Group {
  const ext = name.toLowerCase();
  if (/\.(glb|gltf|blend|fbx|obj|usdz|stl)(\.gz)?$/.test(ext)) return 'Modelos 3D';
  if (/(^|[\s._-])(prompts?|briefing|handoff)([\s._-]|$)/.test(ext) && /\.(txt|md|pdf|docx|json|ya?ml)$/.test(ext)) return 'Prompts';
  if (/\.(zip|rar|7z|tar|tgz|gz|bz2|xz)$/.test(ext)) return 'Arquivos compactados';
  if (/\.(avif|gif|heic|jpe?g|png|svg|webp|mp4|webm|mov)$/.test(ext)) return 'Imagens e vídeo';
  if (/\.(txt|md|pdf|docx?|xlsx?|csv|odt)$/.test(ext)) return 'Documentos';
  if (/\.(patch|diff|m?js|ts|tsx|css|html|py|json|ya?ml)$/.test(ext)) return 'Código';
  return 'Outros';
}

export function validName(name: string) {
  return Boolean(name.trim() && name.length <= 160 && !/[\/\\\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name) &&
    name !== '.' && name !== '..');
}

export interface Selection {
  id: string;
  file: File;
  group: Group;
  note: string;
}

function atPath(file: File, path: string): File {
  const copy = new File([file], file.name, { type: file.type, lastModified: file.lastModified });
  Object.defineProperty(copy, 'webkitRelativePath', { value: path + '/' + file.name });
  return copy;
}

export function makeBatch(project: string, context: string, selection: Selection[], now = new Date(), id = crypto.randomUUID()) {
  if (!validName(project) || !selection.length) throw new Error('Informe um nome de projeto válido e selecione arquivos.');
  const folder = now.toISOString().slice(0, 10) + ' · ' + id;
  const paths = new Set<string>();
  const items = selection.map(({ file, group, note }) => {
    if (!groups.includes(group) || !validName(file.name) || file.size < 1 || file.size > maxBytes)
      throw new Error('Arquivo incompatível (nome inválido, vazio ou acima de 512 MiB) · ' + file.name);
    const path = group + '/' + file.name;
    const key = path.normalize('NFC').toLowerCase();
    if (paths.has(key)) throw new Error('Há dois arquivos com o mesmo destino · ' + path);
    paths.add(key);
    return { path, original: file.name, bytes: file.size, modifiedAt: new Date(file.lastModified).toISOString(), type: file.type || null, note: note.trim() };
  });
  const index = {
    schema: 1,
    purpose: 'Relação de arquivos planejados. A presença de uma entrada não confirma o envio.',
    project,
    context: context.trim(),
    batch: id,
    createdAt: now.toISOString(),
    items,
  };
  const manifest = new File([JSON.stringify(index, null, 2) + '\n'], 'indice-do-lote.json', { type: 'application/json' });
  return {
    folder,
    files: [...selection.map(({ file, group }) => atPath(file, folder + '/' + group)), atPath(manifest, folder)],
  };
}
