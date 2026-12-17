import { indexedQueue, uploadQueue } from './upload-queue.mjs';
import { formatUploadBytes, uploadSceneState } from './upload-scene.mjs';
import { connectUploadPanel } from './upload-panel.ts';

export function mountUploadPanel({ api, complete, openOnDrive }) {
  return connectUploadPanel({
    openOnDrive, uploadSceneState, formatUploadBytes,
    createQueue: (update, onComplete) => uploadQueue({
      api, update, complete: onComplete, store: indexedQueue(globalThis.indexedDB),
      online: () => navigator.onLine, locks: navigator.locks,
    }),
    complete,
  });
}
