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

export function projectFolder(project?: string | null) {
  const name = project?.trim().normalize('NFC');
  if (!name) return 'Sem projeto';
  if (!validName(name)) throw new Error('O nome do projeto não pode ser usado como pasta.');
  return name;
}
