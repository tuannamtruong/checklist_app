#!/usr/bin/env python3
"""Count this device's helper writes that land while MEGAsync is uploading the log -- docs/bugs/helper-write-500-mega-lock.md.

    python3 scripts/mega-write-overlap.py <MEGAsync.log>
"""
import sys, re, datetime
ts = lambda s: datetime.datetime.strptime(s, "%m/%d-%H:%M:%S.%f")
writes, uploads, start = [], [], None
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    if "0c735ed0" not in line: continue
    t = ts(line.split()[0])
    if ".tmp" in line and "Ignoring notification" in line:
        if not writes or (t - writes[-1]).total_seconds() > 0.5: writes.append(t)
    elif "Transfer (UPLOAD) starting" in line: start = t
    elif "Transfer (UPLOAD) finished" in line and start: uploads.append((start, t)); start = None
# a write is "inside" if it lands while MEGA is uploading (reading) the target
inside = [w for w in writes if any(a <= w <= b for a, b in uploads)]
dur = sorted((b - a).total_seconds() for a, b in uploads)
print(f"writes={len(writes)} uploads={len(uploads)} writes-during-upload={len(inside)}")
if dur: print(f"upload seconds: median={dur[len(dur)//2]:.2f} max={dur[-1]:.2f}")
for w in inside[-10:]: print("  write during upload at", w.time())
