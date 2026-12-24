// Danbooru serves at most 200 posts per page; subsequent pages retain the selection.
export const maxItems = 200;
// A Danbooru page costs CPU per post, and Workers Free allows about 10 ms per request.
export const booruPageSize = 40;
export const maxFollowRecent = 60;
export const maxFileBytes = 60_000_000;
export const maxBundleBytes = 2 * 1024 ** 3;
export const driveBufferBytes = 256 * 1024 ** 2;
export const maxZipItems = 500;

export class BodySizeError extends RangeError {
  constructor(size) {
    super('Response exceeds the allowed size.');
    this.size = size;
  }
}

export async function readBytes(response, limit, signal) {
  const declared = Number(response.headers.get('Content-Length'));
  if (!response.body) throw new Error('A fonte não retornou o conteúdo do arquivo.');
  if (declared > limit) {
    await response.body.cancel();
    throw new BodySizeError(declared);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new BodySizeError(size);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}
