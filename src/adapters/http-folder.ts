// A folder reached through this device's own loopback helper — the Firefox
// path, architecture.md §7.1.
//
// Firefox and Safari have no File System Access API and are not getting one:
// handing a web page a real directory is authority they have decided not to
// grant. So the process that served the page hands the folder over instead.
//
// It is not a sync server and cannot become one. It binds 127.0.0.1, no other
// device can reach it, and no device ever syncs *through* it — two devices
// could run different helpers, or none, and converge identically, because the
// only thing they share is the folder.

import { isPictureName, refuseUnlessPicture, type FolderAdapter } from '../core/folder';

/** The helper's own prefix, on the origin that served the page. */
const BASE = '/folder';

export interface HelperInfo {
  /**
   * Whether a helper answered at all. It tells "this page was served by
   * something else" from "the helper is here and holding nothing", which are
   * the same `configured: false` to the adapter and two different sentences to
   * the user — architecture.md §4.
   */
  present: boolean;
  configured: boolean;
  /** The folder's own name, never a path assembled here — code-standard.md §1. */
  name?: string;
}

interface FileMeta {
  path: string;
}

export class HttpFolderError extends Error {
  constructor(action: string, name: string, status: number | string, reason = '') {
    super(`folder helper: ${action} ${name} failed: ${status}${reason ? ` (${reason})` : ''}`);
    this.name = 'HttpFolderError';
  }
}

/** The error, with the helper's own `{"error": ...}` as the reason — a bare 500 says nothing about why. */
async function failed(action: string, name: string, response: Response): Promise<HttpFolderError> {
  let reason = '';
  try {
    reason = String(((await response.json()) as { error?: unknown }).error ?? '');
  } catch {
    // Not the helper's JSON: the status is all there is.
  }
  return new HttpFolderError(action, name, response.status, reason);
}

/**
 * "Is there a helper, and does it have a folder?" — the one question startup
 * asks it. A page served from anywhere else answers no by failing to connect,
 * which is not an error worth showing.
 */
export async function helperInfo(base = BASE): Promise<HelperInfo> {
  try {
    const response = await fetch(`${base}/info`);
    if (!response.ok) return { present: true, configured: false };
    // `present` is this side's word, not the helper's: the helper knows it
    // exists and has never had reason to say so.
    return { ...((await response.json()) as HelperInfo), present: true };
  } catch {
    return { present: false, configured: false };
  }
}

export function httpFolder(base = BASE): FolderAdapter {
  const fileUrl = (name: string) => `${base}/file/${encodeURIComponent(name)}`;

  return {
    async list() {
      const response = await fetch(`${base}/list?prefix=`);
      if (!response.ok) throw await failed('listing', base, response);
      const metas = (await response.json()) as FileMeta[];
      return metas.map((meta) => meta.path);
    },

    async read(name) {
      const response = await fetch(fileUrl(name));
      if (response.status === 404) return null;
      if (!response.ok) throw await failed('reading', name, response);
      return isPictureName(name) ? await response.blob() : await response.text();
    },

    async write(name, content) {
      const response = await fetch(fileUrl(name), {
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: content,
      });
      if (!response.ok) throw await failed('writing', name, response);
      // Read to the end: a response whose body is never read never reaches the
      // page's resource timing, and PF-3's line rides on its Server-Timing.
      await response.text();
    },

    async remove(name) {
      refuseUnlessPicture(name);
      const response = await fetch(fileUrl(name), { method: 'DELETE' });
      if (!response.ok && response.status !== 404) {
        throw await failed('removing', name, response);
      }
    },
  };
}
