import { DriveError, driveRequest, folderType, validId } from '../drive-files.mjs';

// Hyperion exposes metadata only. In particular, no content, preview, write capability,
// Google credentials or public sharing links are returned through this MCP module.
const api = 'https://www.googleapis.com/drive/v3';
const fields = 'id,name,mimeType,parents,trashed,size,createdTime,modifiedTime,md5Checksum,sha256Checksum,imageMediaMetadata(width,height)';
const kinds = { folder: "mimeType = '" + folderType + "'", image: "mimeType contains 'image/'", file: "mimeType != '" + folderType + "'" };
const quote = value => "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
const bytes = new TextEncoder();

function boundedName(value) {
  const text = typeof value === 'string' ? value : '';
  let name = '', length = 0;
  for (const ch of text) {
    length += bytes.encode(ch).length;
    if (length > 512) break;
    name += ch;
  }
  return { name, ...(name !== text ? { nameTruncated: true } : {}) };
}
const dimension = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const sizeOf = value => typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const date = value => typeof value === 'string' && value.length <= 40 ? value : null;
function metadata(file) {
  if (!file || !validId(file.id) || typeof file.name !== 'string' || typeof file.mimeType !== 'string' || file.trashed === true) throw new DriveError(404, 'File unavailable.');
  return {
    id: file.id, ...boundedName(file.name),
    mimeType: typeof file.mimeType === 'string' ? file.mimeType.slice(0, 120) : '',
    parent: Array.isArray(file.parents) && file.parents.length === 1 && validId(file.parents[0]) ? file.parents[0] : null,
    size: sizeOf(file.size), createdAt: date(file.createdTime), modifiedAt: date(file.modifiedTime),
    ...(/^[a-f0-9]{32}$/i.test(file.md5Checksum ?? '') ? { md5: file.md5Checksum.toLowerCase() } : {}),
    ...(/^[a-f0-9]{64}$/i.test(file.sha256Checksum ?? '') ? { sha256: file.sha256Checksum.toLowerCase() } : {}),
    width: dimension(file.imageMediaMetadata?.width), height: dimension(file.imageMediaMetadata?.height),
  };
}

export function hyperionRead(token, fetcher) {
  const read = async (path, params) => (await driveRequest(api + path + '?' + new URLSearchParams(params), token, {}, fetcher)).json();

  async function file(value, root = false) {
    if (!validId(value) && !(root && value === 'root')) throw new DriveError(400, 'Invalid Drive identifier.');
    const found = await read('/files/' + value, { fields, supportsAllDrives: 'true' });
    if (value !== 'root' && found.id !== value) throw new DriveError(404, 'File unavailable.');
    return metadata(found);
  }
  async function folder(value = 'root') {
    const found = await file(value, true);
    if (found.mimeType !== folderType) throw new DriveError(404, 'Folder unavailable.');
    return found;
  }
  async function list(args, search) {
    const page = args.page ?? '';
    const pageSize = args.page_size ?? 25;
    const kind = args.kind ?? '';
    if (typeof page !== 'string' || page.length > 2048 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 40 ||
        (kind && !Object.hasOwn(kinds, kind))) throw new DriveError(400, 'Invalid listing filter.');
    const location = search && !args.folder_id ? null : await folder(args.folder_id);
    const term = args.query?.trim();
    if (search && (typeof term !== 'string' || !term || term.length > 120 || /[\p{Cc}]/u.test(term)))
      throw new DriveError(400, 'Search term required.');
    let q = 'trashed = false';
    if (location) q += ' and ' + quote(location.id) + ' in parents';
    if (search) q += ' and name contains ' + quote(term);
    if (kind) q += ' and ' + kinds[kind];
    const result = await read('/files', {
      q, spaces: 'drive', includeItemsFromAllDrives: 'true', supportsAllDrives: 'true',
      fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
      pageSize: String(pageSize), orderBy: 'name_natural', ...(page ? { pageToken: page } : {}),
    });
    if (result.incompleteSearch || !Array.isArray(result.files) || result.files.length > pageSize ||
        (result.nextPageToken != null && (typeof result.nextPageToken !== 'string' || result.nextPageToken.length > 2048)))
      throw new DriveError(503, 'The Drive returned an incomplete listing. Retry with a narrower query.');
    return { module: 'Hyperion', readOnly: true, folder: location, files: result.files.map(metadata), next: result.nextPageToken ?? '' };
  }
  return {
    list: args => list(args, false),
    search: args => list(args, true),
    info: async args => ({ module: 'Hyperion', readOnly: true, file: await file(args.file_id) }),
  };
}
