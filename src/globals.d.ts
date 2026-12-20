// The host objects the DOM library does not describe, and one build constant.
//
// Both are real capabilities of a real target — the File System Access
// permission model on Chromium, and the Java bridge the Android shell injects —
// and neither is optional to the design, so they are declared rather than cast
// away at the call site.

import type { AndroidBridge, AndroidChannel } from './adapters/android-folder';

declare global {
  interface FileSystemHandlePermissionDescriptor {
    mode?: 'read' | 'readwrite';
  }

  interface FileSystemHandle {
    queryPermission(
      descriptor?: FileSystemHandlePermissionDescriptor,
    ): Promise<'granted' | 'denied' | 'prompt'>;
    requestPermission(
      descriptor?: FileSystemHandlePermissionDescriptor,
    ): Promise<'granted' | 'denied' | 'prompt'>;
  }

  /** The async iterators the DOM library still omits from the directory handle. */
  interface FileSystemDirectoryHandle {
    keys(): AsyncIterableIterator<string>;
    values(): AsyncIterableIterator<FileSystemHandle>;
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  }

  interface DirectoryPickerOptions {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: string | FileSystemHandle;
  }

  function showDirectoryPicker(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;

  /** Injected by `MainActivity` — architecture.md §7.2. Absent everywhere else. */
  var AndroidFolder: AndroidBridge | undefined;
  /** Injected by `MainActivity` where the WebView has the message listener — past_decision.md §24. */
  var AndroidFolderChannel: AndroidChannel | undefined;
  /** Where the fallback answer of the folder bridge arrives. */
  var __androidFolderDone: ((json: unknown) => void) | undefined;
  /** X-42. The short git SHA of this build, replaced by `define` in `vite.config.ts`. */
  const __APP_VERSION__: string;
}

export {};
