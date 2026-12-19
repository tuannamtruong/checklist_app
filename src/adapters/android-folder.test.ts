// The asynchronous bridge — past_decision.md §24. The Java side is played by a
// fake that answers later and out of order, which is test.md §1's one allowed
// stand-in; the adapter is then held to the same contract as every other one.

import { describe, expect, it } from 'vitest';
import { androidFolder, type AndroidBridge, type AndroidChannel } from './android-folder';
import { folderContract } from './conformance';

interface Request {
  id: number;
  m: string;
  name: string;
  content?: string;
}

/** The Java side over a Map: a size and a last-modified per file, as `list` reports them. */
function fakeJava(options: { stamped?: boolean } = {}) {
  const files = new Map<string, { content: string; modified: number }>();
  let clock = 1;
  const reads: string[] = [];
  const queue: { answer: string; post: (json: string) => void }[] = [];

  const answer = (request: Request): object => {
    const { id, m, name } = request;
    switch (m) {
      case 'list':
        return {
          id,
          ok: true,
          value: [...files].map(([file, { content, modified }]) => ({
            name: file,
            size: content.length,
            modified: options.stamped === false ? 0 : modified,
          })),
        };
      case 'read':
        reads.push(name);
        return { id, ok: true, value: files.get(name)?.content ?? null };
      case 'write':
        files.set(name, { content: request.content ?? '', modified: clock++ });
        return { id, ok: true, value: null };
      case 'remove':
        if (!name.startsWith('pictures/')) return { id, ok: false, error: `refused: ${name}` };
        files.delete(name);
        return { id, ok: true, value: null };
    }
    return { id, ok: false, error: 'unknown request' };
  };

  const channel: AndroidChannel = {
    onmessage: null,
    postMessage(data) {
      // The work happens now, in order, as on the one executor; the answer is
      // posted later, and newest first, so the page cannot rely on the order.
      queue.unshift({ answer: JSON.stringify(answer(JSON.parse(data) as Request)), post: (json) => channel.onmessage?.({ data: json }) });
      setTimeout(() => {
        for (const { answer: json, post } of queue.splice(0)) post(json);
      }, 0);
    },
  };

  const bridge: AndroidBridge = {
    hasFolder: () => true,
    folderName: () => 'Checklist',
    pickFolder: () => {},
    request: () => {
      throw new Error('the fallback is not under test here');
    },
  };
  return { files, reads, channel, bridge, answer };
}

describe('android-folder', () => {
  folderContract({
    name: 'android-folder',
    open: () => {
      const java = fakeJava();
      return androidFolder(java.bridge, java.channel);
    },
  });

  it('answers each call with its own answer when they arrive out of order', async () => {
    const java = fakeJava();
    const folder = androidFolder(java.bridge, java.channel);
    await folder.write('checklist.1111aaaa.ops.jsonl', 'a\n');
    await folder.write('checklist.2222bbbb.ops.jsonl', 'b\n');
    const [a, b] = await Promise.all([
      folder.read('checklist.1111aaaa.ops.jsonl'),
      folder.read('checklist.2222bbbb.ops.jsonl'),
    ]);
    expect([a, b]).toEqual(['a\n', 'b\n']);
  });

  it('rejects with the error Java answered', async () => {
    const java = fakeJava();
    const channel: AndroidChannel = {
      onmessage: null,
      postMessage(data) {
        const { id } = JSON.parse(data) as Request;
        setTimeout(() => channel.onmessage?.({ data: JSON.stringify({ id, ok: false, error: 'disk full' }) }));
      },
    };
    const folder = androidFolder(java.bridge, channel);
    await expect(folder.write('checklist.1111aaaa.ops.jsonl', 'x')).rejects.toThrow(/writing .* disk full/);
  });

  it('drops an answer to an id it never sent', async () => {
    const java = fakeJava();
    const folder = androidFolder(java.bridge, java.channel);
    java.channel.onmessage?.({ data: JSON.stringify({ id: 999, ok: true, value: 'stale' }) });
    java.channel.onmessage?.({ data: 'not json' });
    expect(await folder.list()).toEqual([]);
  });

  it('answers through the fallback where there is no channel', async () => {
    const java = fakeJava();
    const bridge: AndroidBridge = {
      ...java.bridge,
      request: (json) => {
        const answer = JSON.stringify(java.answer(JSON.parse(json) as Request));
        setTimeout(() => globalThis.__androidFolderDone?.(answer));
      },
    };
    const folder = androidFolder(bridge, null);
    await folder.write('checklist.1111aaaa.ops.jsonl', 'x\n');
    expect(await folder.read('checklist.1111aaaa.ops.jsonl')).toBe('x\n');
  });

  it('does not cross the bridge to read a file whose stamps have not moved', async () => {
    const java = fakeJava();
    const folder = androidFolder(java.bridge, java.channel);
    const name = 'checklist.1111aaaa.ops.jsonl';
    java.files.set(name, { content: 'peer\n', modified: 7 });
    await folder.list();
    const first = await folder.read(name);
    await folder.list();
    const second = await folder.read(name);
    expect(second).toBe(first);
    expect(java.reads).toEqual([name]);

    java.files.set(name, { content: 'peer\nmore\n', modified: 7 });
    await folder.list();
    expect(await folder.read(name)).toBe('peer\nmore\n');
    expect(java.reads).toEqual([name, name]);
  });

  it('reads again when the last-modified is unknown', async () => {
    const java = fakeJava({ stamped: false });
    const folder = androidFolder(java.bridge, java.channel);
    const name = 'checklist.1111aaaa.ops.jsonl';
    java.files.set(name, { content: 'peer\n', modified: 0 });
    await folder.list();
    await folder.read(name);
    await folder.list();
    await folder.read(name);
    expect(java.reads).toEqual([name, name]);
  });
});
