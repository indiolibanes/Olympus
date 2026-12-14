// Fields returned by the status endpoint. Older hosts may omit optional values.
export interface DriveStatus {
  drive: boolean;
  account?: string | null;
  accountId?: string | null;
  queueOwner?: string | null;
  persistentDrive?: boolean;
  persistentSession?: boolean;
  driveIssue?: string | null;
  sessionState?: 'unconfigured' | 'absent' | 'connected' | 'reauthorization_required' | 'unrecognized';
  imageCatalog?: boolean;
  oauthStateCookiePresent?: boolean;
}

export function workspaceStatus(status: DriveStatus) {
  return {
    account: status.account,
    accountId: status.accountId,
    queueOwner: status.queueOwner,
    persistentSession: Boolean(status.persistentSession),
    imageCatalog: status.imageCatalog === true,
  };
}

export interface UploadDestination {
  id: string;
  name: string;
}

export function destinationKey(prefix: string, owner: DriveStatus['queueOwner'], account: DriveStatus['accountId']) {
  return owner && account
    ? [prefix, 'upload-destination', owner, account].map(encodeURIComponent).join(':')
    : null;
}

export function readDestination(key: string | null): UploadDestination | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    const value: unknown = raw && JSON.parse(raw);
    if (value && typeof value === 'object' && 'id' in value && 'name' in value &&
        typeof value.id === 'string' && /^[A-Za-z0-9_-]{5,200}$/.test(value.id) &&
        typeof value.name === 'string') return { id: value.id, name: value.name };
  } catch { /* Missing or inaccessible preferences fall back to the workspace root. */ }
  return null;
}

export function writeDestination(key: string | null, folder: UploadDestination | null): boolean {
  if (!key) return false;
  try {
    if (folder) localStorage.setItem(key, JSON.stringify({ id: folder.id, name: folder.name }));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
