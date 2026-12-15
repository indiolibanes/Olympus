import { recordActivity } from './activity/journal.mjs';
import { apiPath } from './host.mjs';
import { fileKind, kindLabel, shortDate } from './file-icons.ts';
import { formatSize } from './library/sizes.mjs';
import { startDisclosure } from './cloud-disclosure.ts';

const dispose = startDisclosure({ apiPath, recordActivity, fileKind, kindLabel, shortDate, formatSize });
window.addEventListener('pagehide', event => {
  if (!event.persisted) dispose();
});
