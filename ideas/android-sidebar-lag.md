# Android: the sidebar hangs, the app feels laggy

Plan only — no code has changed. Written 2026-12-19 against `implementation` at `22b442a`.

## 1. Symptom

On the phone (the APK, `packaging/android/`), tapping `☰` *sometimes* freezes the app for one to a few seconds before
the drawer slides in. Between those freezes the app feels sluggish rather than broken.

"Sometimes" is the clue. Opening the drawer costs almost nothing: the `<aside>` is always mounted and only its
`-translate-x-full` class flips (`src/ui/Shell.svelte`, `view.setDrawer`), plus one backdrop button. That cannot take
seconds on its own. A cheap action that is *occasionally* slow is a cheap action that lands while the main thread is
busy with something else. So the question is what holds the page's main thread for seconds, and when.

## 2. Diagnosis

### 2.1 The main cause: the folder bridge blocks the page's JavaScript thread

`src/adapters/android-folder.ts:9-11` and `FolderBridge.java:28-31` both say:

> a @JavascriptInterface call runs on the WebView's binder thread rather than the UI thread, so blocking file I/O there
> is correct.

That is half true. The work runs off Android's UI thread, but **a `@JavascriptInterface` call is synchronous from the
page's side**: the renderer's JS thread stops at `android.list()` / `android.read()` / `android.write()` until Java
returns. The adapter's methods are `async`, but that only wraps a result that already arrived. While the call is out,
the page handles no taps, runs no handlers and paints no frames that need the main thread. A tap on `☰` during it waits
in the queue, which is the freeze.

### 2.2 Why each call takes so long: SAF through `DocumentFile`

Every `DocumentFile` getter is a separate `ContentResolver` query, a cross-process call into the documents provider. And
the bridge calls them in loops:

| Bridge call | What it costs in provider queries (n = files in the folder, p = pictures) |
| --- | --- |
| `dir()` (called by every method) | `fromTreeUri` + `canRead()` = 1+ |
| `list()` | `listFiles()` + `getName()` per file + `findFile("pictures")` (another n) + `getName()` + `isFile()` per picture: about **2n + 2p** |
| `read(name)` | `dir()` + `findFile(name)`: `listFiles` + `getName` per file, about **n**, then the open and the read |
| `write(name, …)` | the same `findFile` scan, then the open and the write |
| `remove(name)` | the same scan again |

A sync folder is rarely tidy: the cloud client's own files, older backups and a `pictures/` folder that only grows. With
a cloud provider's document provider (Drive, OneDrive, Dropbox via SAF) each query can be tens of milliseconds. A cycle
with 3 peers and 200 pictures is several hundred queries, **all inside blocking calls**.

### 2.3 When it happens: the sync cycle, which fires exactly when the drawer is likely to be opened

`src/app/sync-cadence.ts` runs `Session.cycle` at:

- **+5 s, +15 s, +60 s after an edit.** Edit a row, then open the drawer to go somewhere else: that is about 5 s later,
  right when the first cycle starts.
- **On resume.** `App.svelte` binds both `onfocus` and `onvisibilitychange` to `refresh()`. Bringing the app back fires
  both, and `SyncCadence.fire` turns the second into an `again`, so **resume runs two full cycles back to back**. The
  first thing done after opening the app is often `☰`.

Each cycle (`src/app/folder-sync.ts`, `Session.cycle`):

1. `list()`, blocking.
2. **every peer file is read whole on every cycle**, blocking, even when it has not changed since the last cycle, then
   decoded (`decodeLog`, a JSON parse per line) on the main thread before the counter comparison throws it away.
3. if anything changed, `mergeTree` re-folds every op of every device, and `conflictsOf` walks all of them again.
4. `pictures.tidy`, then `generation++`, which re-runs the effect in every mounted `Picture.svelte`. A picture with no
   cached URL (missing, or still arriving) calls `read` again: **blocking again, with the base64 decode on the main
   thread**.

Writes have the same shape: every edit, 250 ms later, writes this device's *whole* file through `write()`, with its
`findFile` scan.

### 2.4 The general lag: main-thread work that is not the bridge

Smaller, and also seen on desktop, but a phone's CPU is 3–6× slower:

- **`Session.conflicts` re-derives on every tree change, not only on op changes.** `Session.svelte.ts:61` reads
  `this.revision` *and* `this.tree`, so `stageBody` (K-7's 1 s debounce while typing a body) triggers a full
  `conflictsOf` over every op of every device, and the sort inside it. `Shell.svelte` reads `session.conflicts` for the
  `Merged` badge, so it is always live. The comment above it says the work happens "when the ops change"; the code also
  does it whenever the *tree* changes.
- **Every `RowMenu` binds two `window` listeners** (`RowMenu.svelte:44`), open or not. There is one per tree row and one
  per sidebar entry, so every tap anywhere runs `onWindowPointerDown` hundreds of times. Each returns at once, but it is
  per-tap work that scales with the tree for a menu that is closed.
- **Each `stageBody` replaces `nodeMap`**, so `resolveTree` runs over the whole map once a second while typing. That is
  by design (the store holds the materialised tree), but it is what makes the item above expensive.

### 2.5 What is not the cause

- The drawer's own markup: always mounted, a transform transition, no blur or filter on the scrim.
- `localStorage` writes in `setDrawer`: one tiny synchronous write.
- The tree's render: it does not depend on `drawerOpen`.

## 3. Confirm before changing anything

The diagnosis comes from reading the code. Measure it first, so each fix can be shown to move a number.

### 3.1 On the phone (the real thing)

1. Enable remote debugging in debug builds: `WebView.setWebContentsDebuggingEnabled(true)` in `MainActivity.onCreate`,
   behind `(getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0`. `make apk` already builds debug.
2. Plug the phone in, open `chrome://inspect` on the laptop, open the app's page, then use the **Performance** panel.
3. Record: edit a row, wait about 5 s, tap `☰`. Then a second recording: background the app, bring it back, tap `☰`.
4. Expect long tasks whose bottom frame is `list` / `read` inside `android-folder.ts`, with almost no JS self-time: the
   thread is waiting, not computing. That confirms §2.1. The number of such frames per cycle confirms §2.3.
5. Note the folder's file count and `pictures/` count, and which provider holds the folder. §2.2's cost depends on both.

### 3.2 On the laptop (repeatable, for before/after numbers)

Extend `scripts/perf.mjs` with an `--android` flag rather than a new script:

- `page.addInitScript` installs a fake `window.AndroidFolder` over an in-memory map, seeded with `bigLog(rows)` and two
  peer logs and about 100 picture names. Each method **busy-waits synchronously**, e.g. 20 ms + 3 ms per file listed or
  scanned, to imitate §2.2's blocking SAF. `folder-choice.ts` then picks the `android` source exactly as on the phone.
- CDP `Emulation.setCPUThrottlingRate { rate: 4 }` and a 390×844 viewport.
- A new phase: edit a row, wait until `data-syncing="true"` (or just 5 s), tap `drawer-button`, and measure **tap until
  `[data-testid=sidebar][data-open=true]`** plus the `event` entries of `PerformanceObserver` (INP-style duration) and
  the `longtask` total.
- A second phase: dispatch `visibilitychange` + `focus` and count how many cycles ran (expect 2 today, 1 after §4.4).

Budget: the tap-to-open under 100 ms, no long task over 50 ms during a cycle. Today's numbers become the baseline in the
PR description.

## 4. The fixes, ranked

| # | Fix | Importance | Effort | Risk |
| --- | --- | --- | --- | --- |
| 4.1 | Asynchronous bridge | **Critical**: removes the freeze itself | M (Java + one TS file) | Low–medium |
| 4.2 | One query per listing, no `findFile` | **High**: makes every cycle and write cheaper | S–M (Java only) | Low |
| 4.3 | Skip a peer file that has not changed | **High**: most cycles become a `list()` | S–M | Low |
| 4.4 | One cycle on resume, not two | Medium | XS | Very low |
| 4.5 | `conflicts` re-derives on op changes only | Medium (typing lag, desktop too) | XS | Low |
| 4.6 | `generation++` only when pictures changed | Medium if notes have pictures | XS | Low |
| 4.7 | `RowMenu` listens to `window` only while open | Low | XS | Very low |
| 4.8 | Remote debugging in debug APKs | Enabler for §3 | XS | None |

Order of work: **4.8 → measure → 4.1 → 4.2 → 4.3 → measure → 4.4–4.7**. 4.1 alone should end the freeze: the cycle still
takes as long, but it waits on another thread while taps are handled. 4.2 and 4.3 make the cycle cheap, which also saves
battery and makes sync visibly faster.

### 4.1 Asynchronous bridge

**Where:** `packaging/android/app/src/main/java/dev/checklist/app/FolderBridge.java`, `MainActivity.java`,
`src/adapters/android-folder.ts`.

**What:**

- Java: the bridge methods stop returning results. Each takes a request id, hands the work to a single-thread
  `ExecutorService` (single, so writes keep their order and one cycle's reads cannot interleave with a write of the same
  file), and returns at once. The finished result goes back to the page as one message `{id, ok, value | error}`.
- The way back: `WebViewCompat.addWebMessageListener` (androidx.webkit 1.11 is already a dependency; gate on
  `WebViewFeature.isFeatureSupported(WEB_MESSAGE_LISTENER)`), with the origin rule set to
  `https://appassets.androidplatform.net` only, so no other origin gets a handle. The listener gives Java a
  `JavaScriptReplyProxy` to post results to. The fallback, `web.evaluateJavascript("__androidFolderDone(...)")` on the
  UI thread, works on every WebView but costs a string escape of the whole payload. Prefer the listener.
- TS: `androidFolder()` keeps a `Map<id, {resolve, reject}>`; `list/read/write/remove` post a request and return the
  pending promise. Nothing above the adapter changes: the contract was already `async`. That is the point of
  architecture.md §4.
- `hasFolder()` and `folderName()` stay synchronous. They are called once at startup by `folder-choice.ts` and are cheap
  once §4.2 removes `canRead()` from the hot path.
- Base64 for pictures stays for now. With the bridge async it no longer blocks; past_decision.md §23.5's path handler
  remains the upgrade if pictures are still slow to draw.

**Edge cases to handle:**

- A page reload (`onActivityResult` calls `web.loadUrl(START)`) while requests are in flight: results for a page that is
  gone must be dropped. Tag requests with a page generation, or ignore unknown ids on the JS side (simplest).
- A failure must still be a value and never a Java exception, as today: `{ok: false, error: "…"}` becomes a rejected
  promise, `AndroidFolderError`, which is exactly what folder-sync and device-log already handle.
- `read` of a missing file resolves `null`, not a rejection (S-7 depends on it).

### 4.2 One query per listing, no `findFile`

**Where:** `FolderBridge.java` only.

**What:**

- Replace `DocumentFile` in the hot paths with `DocumentsContract` directly: one
  `ContentResolver.query(buildChildDocumentsUriUsingTree(tree, parentDocId), [DOCUMENT_ID, DISPLAY_NAME, MIME_TYPE,
  SIZE, LAST_MODIFIED])` per directory. That is **one IPC for the folder and one for `pictures/`**, instead of 2n + 2p.
- Keep the last listing as `name → documentUri` (plus size and last-modified, for §4.3). `read`, `write` and `remove`
  look the name up there; only a miss (a file created since) falls back to a fresh listing. That removes every
  `findFile`.
- `write` to an existing name opens the cached URI with `"wt"` directly; only a new file goes through `createDocument`
  and the display-name check that is there today (keep it: S-3 depends on the name).
- Cache the tree's root document id and the `pictures/` document id. `dir().canRead()` per call goes, and `hasFolder()`
  keeps its check.
- An invalid cached URI (the file was deleted or renamed by the provider) throws `FileNotFoundException`. Treat that as
  a cache miss and list again, once.

### 4.3 Skip a peer file that has not changed

**Where:** `src/adapters/android-folder.ts` (and Java returning metadata); optionally `src/app/folder-sync.ts`.

**What:** today every cycle reads and decodes every peer file in full. Two ways, smallest first:

- **Inside the adapter, contract unchanged.** Java's `list` result carries `{name, size, modified}`; the adapter keeps
  `name → {size, modified, text}` from the last `read`. `read(name)` with an unchanged stamp returns the cached string
  without crossing the bridge. Then in `FolderSync.readPeer`, `if (text === this.lastText.get(device)) return {changed:
  false, described: false}` before `decodeLog`. The cached string is the same reference, so that compare is O(1). The
  four-method contract (architecture.md §4) is untouched.
- **In the contract**, `list()` returning stamps for every adapter, which would let the FSAA and HTTP adapters skip too.
  That is an architecture.md §4 change and a past_decision.md entry. Do it only if desktop sync is ever measured slow.

Caveat for the doc: some providers report a coarse or unchanged `LAST_MODIFIED` on in-place rewrites. Use size **and**
mtime, and on doubt read. A false "changed" costs one read; a false "unchanged" would hide a peer's ops until the next
size change, which is not acceptable. If a provider is found that does both, drop the cache for that provider.

### 4.4 One cycle on resume, not two

**Where:** `src/app/sync-cadence.ts` (or `App.svelte`).

**What:** `focus` and `visibilitychange → visible` arrive together on resume, and each calls `refresh()`. Make
`refresh()` a no-op if a cycle *started* less than about 2 s ago and is still running or just ended. The `↻` button
keeps working, because a human press is seconds apart. Cheapest form: in `refresh`, `if (this.running) return;` before
`fire()`. Keep `again` itself: the decay timer also calls `fire()`, and a timer that lands mid-cycle still needs the
extra pass afterwards.

### 4.5 `conflicts` re-derives on op changes only

**Where:** `src/app/Session.svelte.ts:61`.

**What:** read the tree with `untrack(() => this.tree)` inside the `$derived.by`, so only `revision` drives it, which is
what the comment above it already claims. Every op change bumps `revision` (`run`, `commitBody`, `cycle`, compaction,
`rename`), and a staged body cannot create a conflict because it is not an op. Same treatment for `devices` if it ever
shows up in a profile (it reads `Date.now()` and nothing reactive but `revision`, so it is fine today).

### 4.6 `generation++` only when the pictures changed

**Where:** `src/app/pictures.svelte.ts`, `tidy`.

**What:** bump `generation` only when the listed picture names differ from the last cycle's (or when a restore or remove
ran). Today every cycle re-runs every mounted `Picture`'s effect, and each one that is still missing reads the folder
again.

### 4.7 `RowMenu` listens to `window` only while open

**Where:** `src/ui/RowMenu.svelte`.

**What:** drop `<svelte:window>` and add the two listeners in an `$effect` that runs only while `open`, removing them in
its teardown. The same behaviour, with zero listeners per closed menu.

### 4.8 Remote debugging in debug APKs

**Where:** `MainActivity.java`. See §3.1. One line behind the debuggable flag, so a release build never exposes the
page.

## 5. Tests

| Change | Test | Layer |
| --- | --- | --- |
| 4.1 | `android-folder.test.ts`: a fake async bridge that answers out of order, answers with an error, answers `null` for a missing file, and answers an unknown id. Run the existing `folderContract` from `src/adapters/conformance.ts` against it, so the async adapter is held to the same contract as the other five | Vitest |
| 4.1 | On the phone: the §3.1 recording shows no long task inside `android-folder.ts`; sync between phone and laptop still converges (edit on each, both see both); pick-folder and reload still work | manual |
| 4.2 | No Java test harness exists; covered by the phone checklist: a folder with 300+ unrelated files and 200 pictures, a new file, a file deleted by the cloud client under the cache, a rename by the provider (the display-name check) | manual |
| 4.3 | Adapter test: same stamp means no bridge call and the same string reference; a changed size or mtime means a read. `folder-sync.test.ts`: the same text twice means no decode and `changed: false` | Vitest |
| 4.4 | `SyncCadence` test: `refresh(); refresh();` within one cycle runs one cycle; `refresh()` after the cycle ends runs another | Vitest |
| 4.5 | `session.test.ts`: `stageBody` leaves `session.conflicts` the same object; `run` with a conflicting edit produces a new one | Vitest |
| 4.6 | `pictures.test.ts`: two `tidy` calls over the same names bump `generation` once | Vitest |
| 4.7 | Existing `ui-smoke` menu checks (opens, Escape closes, outside tap closes) must still pass | ui-smoke |
| all | `make verify` (check, test, ui-smoke, docs) and `make perf ARGS='--android'` before and after, numbers in the PR | all |

## 6. Docs to change first

`docs/` is the source of truth and comes before code (CLAUDE.md):

- **architecture.md §7.2**: the bridge is asynchronous (request id, executor, web message listener); the listing is one
  query per directory; why. Also fix the "blocking is correct" claim, which is the misunderstanding this plan exists to
  correct.
- **past_decision.md**: a new section, *synchronous vs asynchronous bridge*, with `evaluateJavascript` vs
  `WebMessageListener` vs a path handler, and what would reopen it. Link from §23.5 (pictures over base64).
- **sync-flow.md §4.7**: if §4.3 lands, a cycle may skip a peer whose stamp did not move, and the rule that a doubt
  means a read.
- **test.md**: the `--android` perf mode and the manual phone checklist from §5.
- Code comments that state the wrong model: `android-folder.ts:9-11`, `FolderBridge.java:28-31`.

## 7. Open questions

- ~~Which provider holds the phone's folder?~~ Answered 2026-12-19 in
  [§8.1 What the folder already says](#81-what-the-folder-already-says): MEGA, 15 device files, 7 pictures, and one 3.2
  MB peer log.
- Is the freeze also seen with the app idle, and not only after an edit or a resume? If yes, something besides the
  cadence is calling the bridge. Look for `Picture` effects (§4.6) first.
- Not proposed: moving the merge into a Web Worker. Once the bridge stops blocking and unchanged peers are skipped, the
  fold runs only when a peer really changed. Reopen if §3's profile shows `mergeTree` or `conflictsOf` over 50 ms on the
  phone.

## 8. Measure first: the performance log

Decided 2026-12-19: an in-app log, switched on and off on `#/settings`, written to this device's own
`checklist.<id>.perf.jsonl` in the sync folder, where the laptop reads it at `D:\MEGA\Checklist\MainApp` (WSL:
`/mnt/d/MEGA/Checklist/MainApp`). Chosen over remote debugging (needs adb, which is not on this machine, and needs the
freeze caught live), `adb logcat` (same, and blind to the page) and a laptop-only reproduction (tests the guess rather
than the phone). Remote debugging (§4.8) stays as plan B.

### 8.1 What the folder already says

| File | Device | Size | Lines |
| --- | --- | --- | --- |
| `checklist.0c735ed0.ops.jsonl` | PC | 3.2 MB | 2149 |
| `checklist.c2f5c036.ops.jsonl` | Handy (the phone) | 103 KB | 244 |
| 13 more | old devices | under 5 KB each | |
| `pictures/` | | 7 files | |

The phone reads the PC's 3.2 MB file whole on **every** cycle, through the blocking bridge (§2.1), and decodes all of it
on the main thread before the counter comparison discards it (§2.3). That makes §4.3 (skip an unchanged peer) nearly as
important as §4.1, and it raises a separate question: why a 2149-op log is 3.2 MB (about 1.5 KB an op), and whether
S-14's compaction is keeping up with it. 15 device files also means `list()` and every `findFile` (§2.2) scan at least
16 entries per call.

### 8.2 How it is built

| Piece | Where | What |
| --- | --- | --- |
| Switch and buffer | `src/app/perf-log.svelte.ts` (new) | Switch in `localStorage` (`checklist.perflog`), off by default. Ring of 500 entries, also kept in `localStorage` every 50 entries and on hide, so a killed WebView loses nothing. `record()`, `timed(label, fn)`, which also calls `performance.measure` so remote debugging sees the same labels |
| Bridge timing | `timedFolder(folder)` in the same file, applied in `src/app/folder-choice.ts` only while on | `list/read/write/remove`: name, ms, bytes. For the Android adapter the time around `await inner.read()` *is* the freeze: the bridge call runs synchronously before the first `await` |
| Cycle phases | `Session.cycle` (total, `mergeTree`), `folder-sync.ts` (`decodeLog` per file), the `conflicts` derived | Four `timed()` calls, all in the app layer; the logic layer stays clock-free |
| Freezes and taps | `PerformanceObserver` for `longtask` and `event` (`durationThreshold: 104`) | Start, duration, and for events the type and the target's `data-testid` (`drawer-button` is the one this plan is about) |
| Context | one line per session | Build, user agent, node count, own log bytes, peer bytes, files listed, pictures |
| Writer | `App.svelte`'s existing `visibilitychange → hidden` handler | `folder.write('checklist.<id>.perf.jsonl', lines)`, overwritten rather than appended. Never through `DeviceLog`, never in the op log |
| Setting | `src/ui/SettingsPage.svelte`, "This device" | A checkbox, plus Copy, the fallback when the file does not arrive |
| Java | `FolderBridge.java` `NAME_PATTERN` | `checklist\.[0-9a-f]{8}\.(ops\|perf)\.jsonl`. Peers already ignore it: `FILE_NAME` in `src/core/op-log.ts:56` matches `.ops.jsonl` only |

One line per entry, e.g.
`{"t":1734612345678,"k":"bridge","m":"read","n":"checklist.0c735ed0.ops.jsonl","ms":2140,"b":3282624}`. `t` is
wall-clock (`performance.timeOrigin + performance.now()`) so a long task lines up with the bridge entry inside it.

Docs first: a requirement under requirements.md §13 Performance budget (a per-device performance log, off by default,
never read by the merge), architecture.md §7.2 for the second file name the bridge accepts, test.md for the tests.

Tests: `perf-log.test.ts` for the ring cap, off-means-passthrough-and-nothing-recorded, and the line format; the
existing `folderContract` run against `timedFolder(memoryFolder())`, so the wrapper is held to the adapter contract.

### 8.3 If it goes wrong

| Premortem | Mitigation | Tripwire |
| --- | --- | --- |
| Android kills the WebView before `hidden`, nothing written | `localStorage` save every 50 entries; written at the next hide | No `perf.jsonl` from Handy 24 h after installing the APK: use Copy |
| A long task has no attribution | Every entry carries `t` and `ms`; match by time window | Two or more >500 ms long tasks with no bridge or cycle entry inside them: §4.8 remote debugging |
| The log itself costs time | Fixed cap, one write per hide, off by default | Laptop `perf.mjs` cycle time up more than 5% with it on: record less |
