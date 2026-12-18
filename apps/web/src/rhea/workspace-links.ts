type Brand = 'drive' | 'gpt' | 'claude' | 'gemini' | 'mega' | 'iris' | 'telegram';
type WorkspaceLink = readonly [href: string, label: string, icon: Brand | readonly Brand[]];

export const workspaceLinks = [
  ['#explorador', 'Google Drive', 'drive'],
  ['#assistente', 'Assistente', ['gpt', 'claude', 'gemini']],
  ['/rhea/mega', 'MEGA', 'mega'],
  ['/rhea/iris', 'Íris', 'iris'],
  ['/rhea/library', 'Telegram', 'telegram'],
  ['/rhea/acervo', 'Nuvem', 'telegram'],
  ['/rhea/gdrive', 'Meu Drive', 'drive'],
] as const satisfies readonly WorkspaceLink[];
