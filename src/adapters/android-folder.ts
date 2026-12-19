// A folder reached through Android's Storage Access Framework — the phone path,
// architecture.md §7.2.
//
// No browser on Android can pick a folder, so the shell picks it: the activity
// fires ACTION_OPEN_DOCUMENT_TREE once, takes a *persistable* permission on the
// result so it survives a reboot, and exposes the tree to the page as
// `window.AndroidFolder`.
//
// The four folder methods are asynchronous on both sides. A @JavascriptInterface
// call runs off Android's UI thread but is synchronous for the page — its
// JavaScript thread waits until Java returns — so a call that waited on the
// provider froze every tap for as long as the provider took. A request goes
// out with an id and returns at once; the answer arrives later as one message,
// through `AndroidFolderChannel` where the WebView has it and through
// `__androidFolderDone` where it does not — past_decision.md §24.
//
// The bridge carries strings, so a picture crosses it as base64 both ways —
// architecture.md §7.2. If that is ever too slow to draw with, the shell
// serves `pictures/` through a path handler instead — past_decision.md §23.5.

import { isPictureName, refuseUnlessPicture, type FolderAdapter } from '../core/folder';

export interface AndroidBridge {
  hasFolder(): boolean;
  /** The folder's own name, for the shell to show — code-standard.md §1. */
  folderName(): string;
  /** Opens the system picker. The page reloads once a folder is granted. */
  pickFolder(): void;
  /**
   * X-15. Shows the granted folder in whatever app the system opens a folder
   * with. Returns an empty string, or a message the page can show — a bridge
   * cannot throw across into JavaScript.
   *
   * Optional: an APK built before X-15 does not have it, and the settings
   * screen feature-detects rather than assuming — architecture.md §4.1.
   */
  openFolder?(): string;
  /** The fallback way in: one request, answered through `__androidFolderDone`. */
  request(json: string): void;
}

/** What `WebViewCompat.addWebMessageListener` injects. */
export interface AndroidChannel {
  postMessage(data: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

/** `list`'s answer: a name and the two stamps a read can be skipped by. */
interface Listed {
  name: string;
  size: number;
  modified: number;
}

interface Answer {
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

export class AndroidFolderError extends Error {
  constructor(action: string, name: string, message: string) {
    super(`android folder: ${action} ${name} failed: ${message}`);
    this.name = 'AndroidFolderError';
  }
}

export function bridge(): AndroidBridge | null {
  return globalThis.AndroidFolder ?? null;
}

const ACTION = { list: 'listing', read: 'reading', write: 'writing', remove: 'removing' } as const;

export function androidFolder(
  android: AndroidBridge,
  channel: AndroidChannel | null = globalThis.AndroidFolderChannel ?? null,
): FolderAdapter {
  let next = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; m: keyof typeof ACTION; name: string }>();
  /** The stamps the last `list` gave each name. */
  const stamps = new Map<string, Listed>();
  /** A log's text as last read, with the stamps it was read under. */
  const texts = new Map<string, { stamp: Listed; text: string }>();

  const done = (json: unknown) => {
    let answer: Answer;
    try {
      answer = JSON.parse(String(json)) as Answer;
    } catch {
      return;
    }
    const call = pending.get(answer.id);
    // An id this page never sent: an answer meant for a page that has since reloaded.
    if (call === undefined) return;
    pending.delete(answer.id);
    if (answer.ok) call.resolve(answer.value ?? null);
    else call.reject(new AndroidFolderError(ACTION[call.m], call.name || 'the folder', answer.error ?? 'failed'));
  };
  globalThis.__androidFolderDone = done;
  if (channel) channel.onmessage = (event) => done(event.data);

  const call = (m: keyof typeof ACTION, name = '', content?: string) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject, m, name });
      const json = JSON.stringify({ id, m, name, content });
      if (channel) channel.postMessage(json);
      else android.request(json);
    });

  return {
    async list() {
      const files = await call('list');
      if (!Array.isArray(files)) throw new AndroidFolderError('listing', 'the folder', 'not a list');
      stamps.clear();
      const names: string[] = [];
      for (const file of files as Listed[]) {
        if (typeof file?.name !== 'string') continue;
        stamps.set(file.name, file);
        names.push(file.name);
      }
      return names;
    },

    async read(name) {
      // sync-flow.md §4.7: an unchanged size *and* last-modified is the same
      // text, and the same string back — no bridge call, no decode. An unknown
      // last-modified is a doubt, and a doubt is a read.
      const stamp = stamps.get(name);
      const held = texts.get(name);
      if (stamp && held && sameStamp(stamp, held.stamp)) return held.text;
      const content = await call('read', name);
      if (typeof content !== 'string') return null;
      if (isPictureName(name)) return fromBase64(content);
      if (stamp && stamp.modified > 0) texts.set(name, { stamp, text: content });
      return content;
    },

    async write(name, content) {
      texts.delete(name);
      const text = typeof content === 'string' ? content : await toBase64(content);
      await call('write', name, text);
    },

    async remove(name) {
      refuseUnlessPicture(name);
      await call('remove', name);
    },
  };
}

function sameStamp(a: Listed, b: Listed): boolean {
  return a.size === b.size && a.modified === b.modified;
}

/** A `String.fromCharCode` per chunk, since one call over 300 KB of arguments overflows the stack. */
async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Blob {
  return new Blob([Uint8Array.from(atob(text), (char) => char.charCodeAt(0))]);
}
