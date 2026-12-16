import { mountReact } from './foundation/mount.ts';
import { fileIcon, fileKind, glyph, kindLabel, shortDate } from './file-icons.ts';
import { recordActivity } from './activity/journal.mjs';
import { bootstrapDriveWorkspace, driveAccount, enqueueFiles, json, openOnDrive, setUploadDestination, submitDrive } from './tools.mjs';
import { apiPath, headerName } from './host.mjs';
import { formatSize } from './library/sizes.mjs';
import { startExplorer } from './workspace-explorer.ts';

export function mountExplorer(openPreview) {
  startExplorer({
    mountReact, fileIcon, fileKind, glyph, kindLabel, shortDate,
    openPreview, recordActivity, bootstrapDriveWorkspace, driveAccount, enqueueFiles, json,
    openOnDrive, setUploadDestination, submitDrive, apiPath, headerName, formatSize,
  });
}
