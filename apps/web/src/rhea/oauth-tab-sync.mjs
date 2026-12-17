import { host } from './host.mjs';
import { watchTab } from './oauth-tab.ts';

export { oauthReturnCode } from './oauth-tab.ts';

const channelName = host.storage + '-oauth';

export function watchOAuthTabReturn(options) {
  return watchTab(channelName, options);
}
