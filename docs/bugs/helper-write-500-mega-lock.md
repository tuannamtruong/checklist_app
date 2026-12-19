# Helper write fails with 500 while MEGAsync uploads the log

Diagnosed 2026-11-25. Open — nothing is fixed yet.

## 1. Symptom

The app shows `HttpFolderError: folder helper: writing checklist.0c735ed0.ops.jsonl failed: 500`. It has become more
frequent recently, and shows up most when moving between tasks or moving a task into a folder.

## 2. Layer

External dependency: MEGAsync holds the file open while uploading it. The size of the log, an application problem, makes
the collision much more likely.

## 3. Evidence

The MEGAsync log (`%LOCALAPPDATA%\Mega Limited\MEGAsync\logs\MEGAsync.log`, timestamps in UTC) shows the helper writing
its `.tmp` while MEGA is still uploading the previous version, after which the target never changes:

```text
17:18:22.337  Transfer (UPLOAD) starting. File: checklist.0c735ed0.ops.jsonl    (mtime 18:18:21 CET)
17:18:22.714  Ignoring notification ... .checklist.0c735ed0.ops.jsonl.tmp        <- helper wrote tmp
17:18:25.139  Transfer (UPLOAD) finished.
              (no "local file addition detected" for that write)
17:18:38.908  local file addition detected ... Fingerprint: 2580905:1795627117    <- next write, 18:18:37 CET
```

The failure reproduces with the helper's own embedded Python and its own `Folder.write`, in `%TEMP%` rather than the
MEGA folder, with a second handle holding the target open:

```text
write while held open: PermissionError [WinError 5] Zugriff verweigert: '...\.checklist.probe.ops.jsonl.tmp' -> '...\checklist.probe.ops.jsonl'
leftover tmp: ['.checklist.probe.ops.jsonl.tmp', 'checklist.probe.ops.jsonl']
```

How busy MEGA is with this one file:

| Log | Helper writes | Full re-uploads | Writes landing mid-upload | Upload time |
| --- | --- | --- | --- | --- |
| `MEGAsync.log` (2026-11-25, afternoon) | 51 | 48 | 5 | median 1.7 s, max 4.7 s |
| `MEGAsync.0.log` (2026-11-25, earlier) | 293 | 285 | 11 | median 1.5 s, max 4.7 s |

## 4. Root cause

File: `packaging/windows/serve.py:166`, the `os.replace(tmp, path)` in `Folder.write`.

- **The failure.** On Windows the rename fails with `PermissionError [WinError 5]` while any other process has the
  target open, and MEGAsync has it open for the whole upload. `_route` turns any `OSError` into a 500 (`serve.py:248`),
  and `src/adapters/http-folder.ts:83` reports that as the error in the banner.
- **Why it is getting more frequent.** The log is 2.6 MB, so every write triggers a 1.5 to 4.7 s full upload. A move
  writes once after the 250 ms debounce, and the sync cycle's receipt writes follow 5 to 15 s later, so the next write
  often lands mid-upload.
- **Why the file is so big.** About 2.35 MB of it is `set` ops whose every field a later `set` overwrites, mostly
  repeated body saves. Compaction would drop those, but it never fires. `compactionDue` (`src/core/compact.ts:194`)
  triggers only when the logs exceed device count × tree size, and all 15 device files count, 13 of which have not been
  written since September or October. That puts the threshold near 3 MB, above the 2.68 MB of logs. The threshold is an
  estimate; `treeBytes` was not run against the real tree.

No data is lost. `DeviceLog.flush` (`src/app/device-log.ts`) keeps the ops pending on a failed write, and the next write
— 17:18:37 above — carried them.

## 5. How to confirm

Count the helper writes that landed during a MEGA upload:

```bash
python3 scripts/mega-write-overlap.py "/mnt/c/Users/Nam/AppData/Local/Mega Limited/MEGAsync/logs/MEGAsync.log"
```

The next time the banner appears, the failed PUT in Firefox DevTools → Network should carry the response body `[WinError
5] Zugriff verweigert ... .tmp -> ...ops.jsonl`.

## 6. Candidate fixes

1. Retry the rename in `Folder.write` for a short while on `PermissionError`. This fixes the symptom, and it is the
   helper's side of the bargain with any provider client that locks files.
2. Make `compactionDue` count only devices that are still active, so compaction fires and the file drops to roughly 0.25
   MB. This narrows the window rather than closing it, and changing the trigger means updating
   [sync-flow.md §4.8.3 When it runs](../sync-flow.md#483-when-it-runs) first.
