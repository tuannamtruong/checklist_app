# Two tabs revert each other's edits

Found 2026-11-25. Open. Diagnosed, not fixed.

## 1. Symptom

With two tabs of the app open in one browser, an edit to Task A in tab 1 and then an edit to Task B in tab 2, reloading
tab 2 shows B but not A.

## 2. Layer

Application code, in the browser. The cause is how the device id and the device log work together: the merge, the
adapters and the sync folder are not involved.

## 3. Evidence

Source: `scripts/two-tabs.mjs`, which runs the real build in Chromium with two pages in one browser context.

```text
after tab 1 writes  A: {"op":"set","id":"n_c6122f8f","c":30,"at":1795620641637,"title":"Task A from tab 1"}
after tab 2 writes  A: (absent)
                    B: {"op":"set","id":"n_f3e2dab9","c":30,"at":1795620641913,"title":"Task B from tab 2"}
tab 2 after reload shows A: false, B: true
```

Two things show up in that output. Tab 2's write removed A's op from the file. Both tabs also gave their op the same
counter, `c:30`.

## 4. Root cause

The tabs share one device id but keep separate copies of the log, so the file has two writers. Four places in the code
combine to cause this:

- **`src/app/device.ts:20`**: the device id is stored in `localStorage`, which every tab on the same origin shares. Both
  tabs therefore write the same file, `checklist.<id>.ops.jsonl`.
- **`src/app/device-log.ts:61-95`**: each tab reads its own file only once, when it starts, into its own in-memory
  `entries` and `counter`.
- **`src/app/device-log.ts:195`**: `flush` writes the whole file from that tab's `entries`. Tab 2's copy never contained
  A, so tab 2's write replaces the file with one that has no A. Reloading tab 2 then reads that file back.
- **`src/app/folder-sync.ts:90`**: the sync cycle skips this device's own file (`device === this.device`). Tab 2
  therefore never picks up anything tab 1 wrote, however many cycles run.

This is already deviation 8 in
[requirements.md §15 Deviations and defects found during verification](../requirements.md#15-deviations-and-defects-found-during-verification)
("Two tabs on one origin are one device with two writers"). The code adds one consequence that the entry does not
mention:

- **Matching counters can split devices apart.** `nextCounter()` (`src/app/device-log.ts:152`) runs separately in each
  tab, so A and B both got counter 30.
- A different device that read the file while it held A records counter 30 as known. When the file later holds B at
  counter 30, `src/app/folder-sync.ts:137-156` sees `arrived === known` and keeps A. That device ends up with A and
  without B, while tab 2 has B and not A.
- This was found by reading the code; the script does not test it.

Even while both tabs are open, they keep overwriting each other: the next time tab 1 writes, it puts A back and removes
B.

## 5. How to confirm

```bash
NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/two-tabs.mjs   # exit 1 = A lost
```

Once a fix is in, the same script is the check: it exits 0. Deviation 8 already says the fix belongs in a lock between
tabs, not in the merge.
