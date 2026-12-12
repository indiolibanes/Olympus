import { setTimeout as pause } from 'node:timers/promises';

const origin = 'https://danbooru.donmai.us';
const tagPattern = /^[^\s:~*-][^\s:*]*$/u;

export async function savedArtistTags(env, wait = pause) {
  const account = JSON.parse(env.DANBOORU_READ ?? env.DANBOORU_FAVORITES);
  const label = env.SHAFT_SAVED_SEARCH_LABEL;
  if (account.sub !== env.IRIS_SUB || !/^[a-z0-9_.-]{1,100}$/i.test(account.username ?? '') ||
    !/^[a-z0-9_-]{16,128}$/i.test(account.apiKey ?? '') || !/^[a-z0-9_-]{1,100}$/.test(label ?? '')) {
    throw new Error('Invalid saved search authorization or label');
  }
  const headers = {
    'Authorization': 'Basic ' + Buffer.from(account.username + ':' + account.apiKey).toString('base64'),
    'User-Agent': 'RHEA Iris daily archive' + (/^[1-9]\d{0,15}$/.test(env.DANBOORU_USER_ID ?? '')
      ? ' (Danbooru user #' + env.DANBOORU_USER_ID + ')' : ''),
  };
  async function read(path, query) {
    await wait(1100);
    const response = await fetch(origin + path + '?' + new URLSearchParams(query),
      { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Object.assign(new Error('Danbooru request failed'), { status: response.status });
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Incomplete saved searches');
    return data;
  }
  const queries = new Set();
  let before;
  for (;;) {
    const rows = await read('/saved_searches.json', { limit: '100', ...(before ? { page: 'b' + before } : {}) });
    for (const row of rows) {
      if (row.labels?.includes(label) && typeof row.query === 'string' && tagPattern.test(row.query)) queries.add(row.query);
    }
    if (rows.length < 100) break;
    const last = rows.at(-1)?.id;
    if (!Number.isSafeInteger(last) || last < 1 || (before && last >= before)) throw new Error('Saved searches cursor stalled');
    before = last;
  }
  const tags = [];
  for (const name of queries) {
    const artists = await read('/artists.json', { 'search[name]': name, limit: '10' });
    if (artists.some(artist => artist.name === name && !artist.is_deleted && !artist.is_banned)) tags.push(name);
  }
  return tags;
}
