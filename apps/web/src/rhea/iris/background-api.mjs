import { DriveError } from '../drive-files.mjs';
import { maxZipItems, readBytes } from './limits.mjs';
import { queuedOriginals } from './server.mjs';

export const backgroundDeadline = 2 * 3600_000;
export const backgroundBatchId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export const jobResponse = (value, status = 200) => Response.json(value, { status, headers: privateHeaders });

export async function irisBackgroundRequest(request, binding, identity, sessionFor, accountHeader, sourceConfig) {
  const url = new URL(request.url);
  const action = url.searchParams.get('background');
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  const sameOrigin = action === 'status'
    ? request.method === 'GET' && (!origin || origin === url.origin) && (!site || site === 'same-origin')
    : request.method === 'POST' && origin === url.origin;
  if (!sameOrigin) return jobResponse({ error: 'Abra a Íris no domínio do Olympus.' }, 403);
  const { sub, exp } = identity ?? {};
  const deadline = Math.min(Date.now() + backgroundDeadline, Number(exp) * 1000);
  if (!sub || !Number.isFinite(deadline) || deadline <= Date.now()) return jobResponse({ error: 'Sua sessão expirou.' }, 401);
  if (action === 'status' && !binding) return jobResponse({ available: false });
  if (!binding) return jobResponse({ error: 'O envio em segundo plano está indisponível.' }, 503);
  if (!['status', 'start', 'cancel'].includes(action)) return jobResponse({ error: 'Operação indisponível.' }, 400);
  try {
    const { session } = await sessionFor(sub) ?? {};
    if (!session?.account || !session.linkId) return action === 'status' ? jobResponse({ available: false })
      : jobResponse({ error: 'O envio em segundo plano precisa de um vínculo persistente com o Meu Drive.' }, 401);
    const { account, linkId } = session;
    let job;
    if (action !== 'status') {
      if (request.headers.get(accountHeader) !== account) return jobResponse({ error: 'A conta do Drive mudou.' }, 409);
      const limit = action === 'start' ? maxZipItems * 6_600 : 256;
      job = JSON.parse(await (await readBytes(request, limit)).text());
      if (!backgroundBatchId.test(job?.id ?? '') || (action === 'start' &&
          (!Array.isArray(job.tokens) || !job.tokens.length || job.tokens.length > maxZipItems ||
          job.tokens.some(token => typeof token !== 'string' || !/^[\w-]+\.[\w-]{43}$/.test(token) || token.length > 6500) ||
          new Set(job.tokens).size !== job.tokens.length))) return jobResponse({ error: 'Lote inválido.' }, 400);
      if (action === 'start') {
        const items = await queuedOriginals({ ...sourceConfig, sub }, job.tokens);
        if (items.length !== job.tokens.length || items.some(item => !item)) {
          return jobResponse({ error: 'Analise a fonte novamente para obter uma seleção válida.' }, 403);
        }
        job = { id: job.id, items };
      } else job = { id: job.id };
    }
    const after = Number(url.searchParams.get('after') ?? 0);
    const object = binding.get(binding.idFromName(sub));
    const response = await object.fetch('https://iris-background.invalid/' + action, {
      method: 'POST', body: JSON.stringify({ sub, account, linkId, deadline, job, after }),
    });
    if (action !== 'status' || !response.ok) return response;
    return jobResponse({ ...await response.json(), account });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return jobResponse({ error: 'Lote inválido.' }, 400);
    if (error instanceof DriveError && [401, 403, 429, 503].includes(error.status)) return jobResponse({ error: error.message }, error.status);
    return jobResponse({ error: 'O servidor não confirmou o envio em segundo plano.' }, 503);
  }
}
