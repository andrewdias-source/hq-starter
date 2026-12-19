// Where an old version goes when HQ replaces or removes a file (never deleted).
// A client's folder may be shared with the client, so old versions under
// <contentRoot>/<Clients>/<client>/… go to the same path under
// <contentRoot>/<Internal (not shared)>/<Clients>/<client>/… instead (hq.config.json).
import path from 'node:path';
import { internalOf } from './config.js';

export function removedDir(dir) {
  return path.join(internalOf(dir) || dir, '_removed');
}
