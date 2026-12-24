import { host } from './host.mjs';

type Brand = 'drive' | 'gpt' | 'claude' | 'gemini' | 'mega' | 'iris' | 'telegram' | 'scrinium' | 'arca';
type WorkspaceLink = readonly [href: string, label: string, icon: Brand | readonly Brand[]];

const links = [
  ['#explorador', 'Google Drive', 'drive'],
  ['#assistente', 'RHEA', ['gpt', 'claude', 'gemini']],
  ['/olympus/mega', 'MEGA', 'mega'],
  ['/olympus/iris', 'Íris', 'iris'],
  ['/olympus/library', 'Telegram', 'telegram'],
  ['/olympus/acervo', 'Nuvem', 'telegram'],
  ['/olympus/gdrive', 'Meu Drive', 'drive'],
  ['/olympus/scrinium', 'Scrinium', 'scrinium'],
  ['/olympus/arca', 'Arca', 'arca'],
] as const satisfies readonly WorkspaceLink[];

// A mirrored host without the Arca function does not offer it.
export const workspaceLinks: readonly WorkspaceLink[] = links.filter(([, , icon]) => icon !== 'arca' || host.arca === true);
