export const MEGA_API_ORIGIN: 'https://g.api.mega.co.nz';
export function parseFolderLink(value: string): string | null;
export function entryLink(
  folderLink: string,
  entry: { downloadId?: unknown; directory: boolean },
): string | null;
