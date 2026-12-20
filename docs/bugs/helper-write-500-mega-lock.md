# Helper write fails with 500 while MEGAsync uploads the log

Diagnosed 2026-11-25. Candidate fix 1 shipped in `d353246` on 2026-12-20, and the 500 came back the same day from a
helper still running the code from before it — [§7 Seen again on 2026-12-20](#7-seen-again-on-2026-12-20). Candidate 2
is still open.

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

## 7. Seen again on 2026-12-20

The banner came back with the same `[WinError 5]`, and PF-1's log in the folder holds the write. It failed in 74 ms
rather than after the 3.1 s of retries `d353246` added, and the `.tmp` it names has no thread id in it, which every
write since `d353246` has:

```text
{"k":"bridge","m":"write","n":"checklist.0c735ed0.ops.jsonl","ms":74,"err":"... 500 ([WinError 5] Zugriff verweigert:
 'D:\\MEGA\\Checklist\\MainApp\\.checklist.0c735ed0.ops.jsonl.tmp' -> '...\\checklist.0c735ed0.ops.jsonl')"}
```

The process answering on 38531 was started at login, at 09:52, and `D:\Ultilities\checklist-windows\serve.py` was
replaced at 12:12. A helper launched from the new bundle never takes over: `already_running` in `serve.py` finds the
port taken, opens the browser on the old one and exits. So updating the bundle changes nothing until the old process
goes — a reboot, or `POST /api/quit`. The log is 3.26 MB by now, up from 2.6 MB, so candidate 2's reason has grown too.

PF-3 makes the next one readable from the log alone —
[requirements.md §13 Performance budget](../requirements.md#13-performance-budget). Every write answers with a `k:
"helper"` line:

| Field | What it says |
| --- | --- |
| `replace` | How long the rename took, retries and waits included, in ms |
| `tries` | How many renames it took. 1 is the normal case; anything more is MEGA, or something like it, holding the file |
| `held` | What Windows' Restart Manager names as holding the file when the first try was refused, such as `MEGAsync (1234)` |
| `helper` | The date of the `serve.py` the running process loaded |
| `stale` | Present when the `serve.py` on disk is newer than that: the case above |

A write that fails after its last try says how many tries, over how long and who held the file in its error text, on the
`bridge` line PF-1 already writes.

Two scripts check that half by half. `scripts/helper-held.py` runs the helper's own `Folder.write` under the bundle's
Python against a file this process holds open, in Windows' temp: held for 300 ms, it lands on the fourth try and names
`Python (<pid>)`; held for good, it fails after 7 tries over 3.2 s and names the same. `scripts/helper-perf.mjs` runs a
copy of `serve.py` on 38532 with Chromium in front of it and reads the `helper` lines back out of the perf log, `stale`
included:

```bash
/mnt/d/Ultilities/checklist-windows/python/python.exe "$(wslpath -w scripts/helper-held.py)"
NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/helper-perf.mjs
```
