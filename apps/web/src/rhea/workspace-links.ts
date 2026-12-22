type Brand = 'drive' | 'gpt' | 'claude' | 'gemini' | 'mega' | 'iris' | 'telegram' | 'scrinium';
type WorkspaceLink = readonly [href: string, label: string, icon: Brand | readonly Brand[]];

export const workspaceLinks = [
  ['#explorador', 'Google Drive', 'drive'],
  ['#assistente', 'Assistente', ['gpt', 'claude', 'gemini']],
  ['/olympus/mega', 'MEGA', 'mega'],
  ['/olympus/iris', 'Íris', 'iris'],
  ['/olympus/library', 'Telegram', 'telegram'],
  ['/olympus/acervo', 'Nuvem', 'telegram'],
  ['/olympus/gdrive', 'Meu Drive', 'drive'],
  ['/olympus/scrinium', 'Scrinium', 'scrinium'],
] as const satisfies readonly WorkspaceLink[];
