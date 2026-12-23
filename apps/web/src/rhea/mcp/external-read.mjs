import { DriveError } from '../drive-files.mjs';
import { hyperionRead } from './hyperion-read.mjs';
import { imageCatalogAccess, imageCatalogDrive } from '../image-catalog-drive.mjs';

const readScope = 'https://www.googleapis.com/auth/drive.readonly';
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{5,200}$' };
const page = { type: 'string', maxLength: 2048 };
const collection = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,39}$' };
const definition = (name, description, properties = {}, required = [], namespace = 'rhea') => ({
  name: namespace + '_' + name, description,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: { type: 'object', properties, required, additionalProperties: false }, outputSchema: { type: 'object' },
});
const hyperion = (name, description, properties = {}, required = []) => definition(name, description, properties, required, 'hyperion');
const statusTool = hyperion('connection_status', 'Check the separately approved Hyperion read-only Drive connection. Does not inspect file contents.');
const listingOptions = {
  folder_id: id, page, page_size: { type: 'integer', minimum: 1, maximum: 40 },
  kind: { type: 'string', pattern: '^(folder|image|file)$' },
};
const fullTools = [
  hyperion('list_folder', 'List metadata in any folder of the separately authorized Google Drive account (not limited to the Olympus workspace). Omit folder_id for My Drive root; paginate using next.', listingOptions),
  hyperion('search_files', 'Search file names in the separately authorized Google Drive account. Optionally limit to the immediate children of a folder; paginate using next.',
    { query: { type: 'string', minLength: 1, maxLength: 120 }, ...listingOptions }, ['query']),
  hyperion('get_file_metadata', 'Read metadata, available checksums and image dimensions for a file in the separately authorized Google Drive account.', { file_id: id }, ['file_id']),
];
const catalogTools = [
  definition('catalog_collections', 'List separately approved image catalog collections.'),
  definition('catalog_list', 'List metadata within a separately approved image catalog collection.', { collection, folder_id: id, page }, ['collection']),
];

// Only a private owner with a valid RHEA read grant can discover the Hyperion status.
function eligible(env, cfg, grant) {
  return env.RHEA_MCP_TENANT_ONLY !== 'true' && cfg.policy?.configured && cfg.policy.mode === 'private' &&
    cfg.policy.owners.includes(grant.actor) && grant.scope?.split(' ').includes(cfg.names.scope.read);
}

// An additional protected approval, never inherited from workspace OAuth or an old grant.
export function externalReadPolicy(env,cfg,grant,now= Math.floor(Date.now()/1000)) {
  if(env.RHEA_MCP_EXTERNAL_READ!=='true'||!eligible(env,cfg,grant)) return null;
  try {
    const rows=JSON.parse(env.RHEA_MCP_EXTERNAL_READ_GRANTS);
    if(!Array.isArray(rows)||rows.length>50) return null;
    const matches=rows.filter(r=>r?.grantId===grant.id);
    if(matches.length!==1) return null;
    const r=matches[0];
    if(r.actor!==grant.actor||r.client!==grant.client||r.account!==grant.account||r.resource!==cfg.resource||r.scope!==grant.scope||!Number.isSafeInteger(r.expires)||r.expires<=now||r.expires>now+86400) return null;
    if(typeof r.fullDrive!=='boolean'||!Array.isArray(r.collections)||r.collections.length>20||new Set(r.collections).size!==r.collections.length||!r.collections.every(k=>typeof k==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(k))) return null;
    return {fullDrive:r.fullDrive,collections:r.collections,expires:r.expires};
  } catch {return null;}
}

export function driveReadFetch(fetcher,allowExchange=false) {
  return (url,options={})=>{
    const u=new URL(url);
    const method=String(options.method??'GET').toUpperCase();
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&u.origin==='https://www.googleapis.com'&&u.pathname.startsWith('/drive/v3/')&&method==='GET'&&!options.body)
      return fetcher(url,{...options,redirect:'manual'});
    if(allowExchange&&u.href==='https://oauth2.googleapis.com/token'&&method==='POST')
      return fetcher(url,{...options,redirect:'manual'});
    throw new Error('External read transport denied.');
  };
}

function readCredential(env, grant) {
  try {
    const rows = JSON.parse(env.RHEA_MCP_DRIVE_READ_CREDENTIALS);
    if (!Array.isArray(rows) || rows.length > 20) return null;
    const matches = rows.filter(row => row?.actor === grant.actor && row.account === grant.account);
    if (matches.length !== 1) return null;
    const c = matches[0];
    if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(c.clientId ?? '') ||
        c.clientId === env.RHEA_GOOGLE_CLIENT_ID || c.clientId === env.RHEA_FULL_DRIVE_CLIENT_ID ||
        typeof c.clientSecret !== 'string' || !c.clientSecret || /\s/.test(c.clientSecret) ||
        typeof c.refreshToken !== 'string' || !c.refreshToken || c.refreshToken.length > 4096 || /\s/.test(c.refreshToken)) return null;
    return c;
  } catch { return null; }
}

export async function readOnlyToken(c, account, fetcher) {
  const transport = driveReadFetch(fetcher, true);
  const response = await transport('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(12000),
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: c.clientId,
      client_secret: c.clientSecret, refresh_token: c.refreshToken, scope: readScope }),
  });
  if (!response.ok) throw new DriveError(401, 'Reconnect the separate read-only Drive account.');
  const token = await response.json();
  // Fail closed if Google omits or returns a broader scope.
  if (token.scope !== readScope || typeof token.access_token !== 'string' || !token.access_token ||
      token.access_token.length > 4096 || String(token.token_type).toLowerCase() !== 'bearer')
    throw new DriveError(403, 'Separate read-only consent is required.');
  const about = await transport('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {
    headers: { Authorization: 'Bearer ' + token.access_token }, signal: AbortSignal.timeout(12000),
  });
  if (!about.ok || (await about.json()).user?.permissionId !== account)
    throw new DriveError(403, 'The approved Google account does not match.');
  return token.access_token;
}

export function externalRead(env, cfg, grant, fetcher = fetch) {
  if (!eligible(env, cfg, grant)) return null;
  const policy = externalReadPolicy(env, cfg, grant);
  const credential = policy?.fullDrive ? readCredential(env, grant) : null;
  const all = policy?.collections.length ? imageCatalogAccess(env, grant.actor) ?? [] : [];
  const allowed = all.filter(c => policy.collections.includes(c.key));
  const tools = [statusTool, ...(credential ? fullTools : []), ...(allowed.length ? catalogTools : [])];
  const active = () => externalReadPolicy(env, cfg, grant);
  async function call(name, args) {
    if (!tools.some(t => t.name === name)) throw new DriveError(403, 'External read approval is unavailable.');
    if (name === statusTool.name) {
      const status = { module: 'Hyperion', scope: 'drive.readonly', readOnly: true, connected: false };
      if (env.RHEA_MCP_EXTERNAL_READ !== 'true') return { ...status, reason: 'disabled' };
      if (!active()?.fullDrive) return { ...status, reason: 'approval_required' };
      if (!credential) return { ...status, reason: 'credential_required' };
      try {
        await readOnlyToken(credential, grant.account, fetcher);
      } catch {
        return { ...status, reason: 'connection_unverified' };
      }
      return active()?.fullDrive ? { ...status, connected: true } : { ...status, reason: 'approval_expired' };
    }
    if (!active()) throw new DriveError(403, 'External read approval is unavailable.');
    let result;
    if (name === 'rhea_catalog_collections') {
      result = { collections: allowed.map(({ key, name }) => ({ key, name, mode: 'read' })) };
    } else if (name === 'rhea_catalog_list') {
      const c = allowed.find(x => x.key === args.collection);
      if (!c) throw new DriveError(404, 'Collection unavailable.');
      result = await imageCatalogDrive(env, { ...c, mode: 'read' }, all, driveReadFetch(fetcher, true)).listing(args.folder_id, args.page);
    } else {
      if (!active()?.fullDrive || !credential) throw new DriveError(403, 'Hyperion approval is unavailable.');
      if (name === 'hyperion_search_files' && !args.query?.trim()) throw new DriveError(400, 'Search term required.');
      const token = await readOnlyToken(credential, grant.account, fetcher);
      const service = hyperionRead(token, driveReadFetch(fetcher));
      result = await (name === 'hyperion_search_files' ? service.search(args) :
        name === 'hyperion_get_file_metadata' ? service.info(args) : service.list(args));
    }
    if (!active()) throw new DriveError(403, 'External read approval expired.');
    return result;
  }
  return { tools, call };
}
