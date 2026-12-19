// The Materialised State Store — past_decision.md §3.
//
// One object holds the tree and publishes changes; the views re-render the
// subtree that changed. The tree is materialised once at load and kept, never
// replayed per read — sync-flow.md §4 forbids the projection-per-read design,
// and that is a rule about this file.
//
// It is also the only place the logic layer's three injected collaborators are
// supplied: the clock, the id and the counter. Everything below it is pure.

import { untrack } from 'svelte';
import { compactionDue } from '../core/compact';
import { conflictsOf, type Conflict } from '../core/conflicts';
import { devicesOf, type DeviceRecord } from '../core/devices';
import { applyOp, foldOps } from '../core/materialise';
import { mergeTree, receiptsOf, type DeviceOps } from '../core/merge';
import { resolveTree, type ResolvedTree } from '../core/tree';
import { isPictureName, type FolderAdapter } from '../core/folder';
import type { DeviceId, EditContext, NodeId, NodeMap, Op, SClock } from '../core/types';
import { DeviceLog } from './device-log';
import { FolderSync, type SyncResult } from './folder-sync';
import { mintNodeId } from './device';
import { Pictures } from './pictures.svelte';
import { perfLog } from './perf-log.svelte';

/** An edit, as edit.ts writes them: tree and context in, ops out. */
export type Edit = (tree: ResolvedTree, ctx: EditContext) => Op[];

export class Session {
  readonly deviceId: DeviceId;
  private readonly log: DeviceLog;
  private readonly folderSync: FolderSync;
  /** P-1 to P-8. The bytes a body's picture marks name, beside the log and never in it. */
  readonly pictures: Pictures;
  private nodeMap = $state<NodeMap>({});
  /** The body each staged node last had *in the log* — see stageBody. */
  private stagedBodies = new Map<NodeId, string | null>();
  /** Bumped whenever the op set changes, so what derives from ops can re-derive. */
  private revision = $state(0);

  /** What `maybeCompact` last weighed, so a cycle that changed nothing weighs nothing. */
  private weighed: { nodes: NodeMap; bytes: number } | null = null;

  /** The last storage failure, for the shell to show rather than swallow. */
  problem = $state<string | null>(null);
  /**
   * Called whenever something reaches the log. It is the sync cadence's
   * activity signal (S-19), and it lives here rather than on every caller
   * because "an edit happened" is exactly what this object already knows.
   */
  onWrote: (() => void) | null = null;
  /** Peer files seen in the last cycle, for the shell to say what sync means here. */
  peers = $state(0);
  syncing = $state(false);

  readonly tree: ResolvedTree = $derived(resolveTree(this.nodeMap));

  /**
   * C-6: derived from merged state, never stored. Reading the whole history to
   * do it is affordable because it happens when the ops change rather than when
   * the view renders — the revision is what `$derived` watches.
   */
  readonly conflicts: readonly Conflict[] = $derived.by(() => {
    void this.revision;
    // The tree also moves on a staged body (K-7), once a second while typing,
    // and a staged body is not an op, so it cannot make a conflict.
    const tree = untrack(() => this.tree);
    return perfLog.timed('conflicts', () => conflictsOf(tree, this.logs));
  });

  /**
   * D-1. Derived from the header lines and the vector, never from the fold —
   * `core/devices.ts` is the only reader of a name, which is what makes D-3
   * structural rather than a promise.
   */
  readonly devices: readonly DeviceRecord[] = $derived.by(() => {
    void this.revision;
    const own = { dev: this.deviceId, name: this.log.name, at: Date.now() };
    return devicesOf(
      [own, ...this.folderSync.peerHeaders],
      receiptsOf(this.logs),
      this.deviceId,
    );
  });

  /**
   * D-4. This device's own ops, newest last, exactly as its file holds them —
   * requirements.md §8. Copied rather than handed out: the log appends in place,
   * so a derived value that returned the same array would never look changed.
   */
  readonly ownOps: readonly Op[] = $derived.by(() => {
    void this.revision;
    return [...this.log.ops];
  });

  /** D-4. The vector this device's header line carries, as of now. */
  readonly ownClock: SClock = $derived.by(() => {
    void this.revision;
    return this.log.clock;
  });

  private constructor(
    log: DeviceLog,
    folderSync: FolderSync,
    pictures: Pictures,
    ops: readonly Op[],
  ) {
    this.log = log;
    this.folderSync = folderSync;
    this.pictures = pictures;
    this.deviceId = log.device;
    this.nodeMap = foldOps(ops);
  }

  /**
   * `suggestedName` is D-5's: applied only when this device's header carries no
   * name at all, so a typed one — or one an earlier launch suggested — is never
   * overwritten. Passed in rather than derived, because deriving it means
   * reading the browser and nothing below the shell may do that.
   */
  static async open(
    folder: FolderAdapter,
    device: DeviceId,
    suggestedName = '',
  ): Promise<Session> {
    let session: Session | undefined;
    const problem = (error: unknown) => {
      console.error(`device ${device}: op log`, error);
      if (session) session.problem = String(error);
    };
    const { log, ops } = await DeviceLog.open(folder, device, {
      onError: problem,
      onSkipped: (count) => {
        console.warn(`device ${device}: skipped ${count} unreadable op line(s)`);
      },
    });
    const folderSync = new FolderSync(folder, device, {
      onError: problem,
      onSkipped: (name, lines) => {
        console.warn(`device ${device}: ${name}: skipped ${lines} unreadable op line(s)`);
      },
    });
    // D-5, requirements.md §8. A rename writes the header and no op, so a
    // device that has never been named costs one header write to arrive with a
    // name — and a device that has one is left exactly as its file holds it.
    if (suggestedName !== '' && log.name === '') log.rename(suggestedName);
    session = new Session(log, folderSync, new Pictures(folder, problem), ops);
    return session;
  }

  get nodes(): NodeMap {
    return this.nodeMap;
  }

  /**
   * D-4. What this device's file cost the last time it was written or read — a
   * plain getter, since the number changes on the debounced write rather than on
   * an edit, and the page that reads it re-renders off `ownOps` anyway.
   */
  get logBytes(): number {
    return this.log.byteLength;
  }

  /** PF-1's context line: what the folder held as of the last cycle. */
  get perfContext(): Record<string, number> {
    const listed = this.folderSync.listed;
    return {
      nodes: Object.keys(this.nodeMap).length,
      own: this.log.byteLength,
      peers: this.peers,
      peerBytes: this.folderSync.peerBytes,
      files: listed.length,
      pictures: listed.filter(isPictureName).length,
    };
  }

  /** This device's file and every peer's, which is what the fold takes. */
  private get logs(): DeviceOps[] {
    return [{ device: this.deviceId, ops: this.log.ops }, ...this.folderSync.logs];
  }

  private get ctx(): EditContext {
    return {
      now: () => Date.now(),
      deviceId: this.deviceId,
      mintId: mintNodeId,
      nextCounter: () => this.log.nextCounter(),
    };
  }

  /**
   * Runs an edit from `core/edit.ts` and keeps both the tree and the log in step.
   * An edit that returns no ops changes neither, which is what makes S-10 a
   * property of the model rather than of every caller.
   */
  run(edit: Edit): Op[] {
    const ops = edit(this.tree, this.ctx);
    if (ops.length === 0) return ops;
    let next = this.nodeMap;
    for (const op of ops) next = applyOp(next, op);
    this.nodeMap = next;
    this.log.append(ops);
    this.revision++;
    this.onWrote?.();
    return ops;
  }

  /**
   * One pass over the folder — sync-flow.md §4.7. Nothing here is on the render
   * path: `SyncCadence` decides when, and the result is a new tree or nothing.
   */
  cycle(): Promise<SyncResult> {
    return perfLog.timed('cycle', () => this.runCycle());
  }

  private async runCycle(): Promise<SyncResult> {
    this.syncing = true;
    let result: SyncResult;
    try {
      result = await this.folderSync.cycle();
    } finally {
      this.syncing = false;
    }
    this.peers = result.peers;
    if (result.changed) {
      this.log.noteReceipts(receiptsOf(this.folderSync.logs));
      this.adopt(perfLog.timed('merge', () => mergeTree(this.logs)));
    }
    // A rename moves nothing the merge reads, so it must not re-fold — but the
    // device list is derived off the same revision, so it has to be told.
    if (result.changed || result.described) this.revision++;
    this.maybeCompact();
    await this.pictures.tidy(this.folderSync.listed, this.nodeMap, Date.now());
    return result;
  }

  /**
   * S-14, fired here because here is where both of its numbers are current: the
   * folder was just listed and read, and the tree was just folded —
   * sync-flow.md §4.8.3.
   *
   * Only this device's own file is ever compacted. A peer's log is not this
   * device's to rewrite, which is one writer per file (S-3) and is also why the
   * cut needs no agreement with anyone.
   */
  private maybeCompact(): void {
    const bytes = this.log.byteLength + this.folderSync.peerBytes;
    // Asked once per answer rather than once per cycle. The trigger weighs the
    // log against a *serialised* tree, and S-19 runs a cycle at +5s, +15s and
    // +60s after one edit: the second and third would serialise the same tree
    // to reach the same conclusion, which on a large tree is tens of
    // milliseconds of a main thread that is otherwise idle. The map's identity
    // is the whole test — the store replaces it whenever anything changes, so
    // the same object is the same answer.
    if (this.weighed?.nodes === this.nodeMap && this.weighed.bytes === bytes) return;
    this.weighed = { nodes: this.nodeMap, bytes };
    if (!compactionDue(bytes, this.peers + 1, this.nodeMap)) return;
    if (this.log.compact()) this.revision++;
  }

  /** D-1. A device names itself; the name reaches the folder in its own header. */
  rename(name: string): void {
    this.log.rename(name);
    this.revision++;
    this.onWrote?.();
  }

  /**
   * A re-fold throws away everything not in the log, and a note body being typed
   * is exactly that until S-20 emits it. Putting the draft back is not a merge
   * decision: the value on screen belongs to the person at the keyboard, and it
   * becomes an op the moment they leave the field.
   */
  private adopt(merged: NodeMap): void {
    let next = merged;
    for (const id of this.stagedBodies.keys()) {
      const draft = this.nodeMap[id]?.body;
      if (draft === undefined || next[id] === undefined) continue;
      next = applyOp(next, { op: 'set', id, body: draft, c: 0, at: Date.now(), dev: this.deviceId });
    }
    this.nodeMap = next;
  }

  /**
   * K-7: a note body's 1 s debounce governs the store, and only the store.
   * The op waits for blur, for navigation, or for 60 s of continuous editing —
   * S-20, because whole-body ops are what actually grow the log.
   *
   * The op applied here carries counter 0 and never reaches the file. Taking a
   * counter for a write that may never happen would leave a hole in the vector.
   */
  stageBody(id: NodeId, body: string): void {
    const node = this.nodeMap[id];
    if (!node || node.body === body) return;
    if (!this.stagedBodies.has(id)) this.stagedBodies.set(id, node.body);
    this.nodeMap = applyOp(this.nodeMap, {
      op: 'set',
      id,
      body,
      c: 0,
      at: Date.now(),
      dev: this.deviceId,
    });
  }

  /** Emits the staged body as one op. Nothing is written if it came back unchanged. */
  commitBody(id: NodeId): void {
    if (!this.stagedBodies.has(id)) return;
    const written = this.stagedBodies.get(id) ?? null;
    this.stagedBodies.delete(id);
    const node = this.nodeMap[id];
    if (!node || node.body === written) return;
    this.log.append([
      {
        op: 'set',
        id,
        body: node.body,
        c: this.log.nextCounter(),
        at: Date.now(),
        dev: this.deviceId,
      },
    ]);
    this.revision++;
    this.onWrote?.();
    if (written !== null) void this.pictures.commit(written, this.nodeMap, Date.now());
  }

  /** P-2. The name to type into the body, or null once the failure is on screen. */
  async addPicture(file: Blob): Promise<string | null> {
    try {
      return await this.pictures.add(file);
    } catch (error) {
      console.error(`device ${this.deviceId}: picture`, error);
      this.problem = String(error);
      return null;
    }
  }

  commitAllBodies(): void {
    for (const id of [...this.stagedBodies.keys()]) this.commitBody(id);
  }

  /** Everything staged or debounced, on disk. Called on the way out of the page. */
  async flush(): Promise<void> {
    this.commitAllBodies();
    await this.log.flush();
  }
}
