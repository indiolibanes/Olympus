import { irisBackgroundRequest } from '../../../src/rhea/iris/background-api.mjs';
import { mobileDriveConfiguration } from '../../../src/rhea/mcp/full-drive-config.mjs';
import { irisRequest } from '../../../src/rhea/iris/server.mjs';

export const onRequest = ({ request, data, env }) => new URL(request.url).searchParams.has('background')
  ? irisBackgroundRequest(request, env.RHEA_IRIS_BACKGROUND, data.cloudflareAccess?.JWT?.payload,
    sub => mobileDriveConfiguration(env)?.links.session(sub), 'X-Rhea-Account', {
      secret: env.RHEA_COOKIE_KEY, danbooruRead: env.RHEA_IRIS_DANBOORU_READ, danbooruUserId: env.RHEA_IRIS_DANBOORU_USER_ID,
    })
  : irisRequest(request, {
  sub: data.cloudflareAccess?.JWT?.payload?.sub,
  secret: env.RHEA_COOKIE_KEY,
  galleries: env.RHEA_IRIS_GALLERIES,
  protectedDomains: env.RHEA_IRIS_PROTECTED_DOMAINS,
  danbooruRead: env.RHEA_IRIS_DANBOORU_READ,
  danbooruUserId: env.RHEA_IRIS_DANBOORU_USER_ID,
  danbooruFavorites: env.RHEA_IRIS_DANBOORU_FAVORITES,
  sauceKey: env.RHEA_SAUCENAO_KEY,
  pixivApiShKey: env.RHEA_IRIS_PIXIV_API_SH_KEY,
});
