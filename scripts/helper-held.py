"""PF-3 on Windows: the helper's write against a file another process holds open.

What MEGAsync does to the log while it uploads it -- docs/bugs/helper-write-500-mega-lock.md.
Run it with the bundle's own Python, so the rename and the Restart Manager are
the ones the helper meets; the folder is a fresh one in Windows' temp, never the
synced one:

    /mnt/d/Ultilities/checklist-windows/python/python.exe "$(wslpath -w scripts/helper-held.py)"

Exits non-zero unless a write held for 300 ms lands after a retry naming this
process, and a write held for good fails saying how many tries and who held it.
"""

import importlib.util
import os
import sys
import tempfile
import threading
from pathlib import Path

# The bundle's Python ignores the script's directory (its ._pth fixes sys.path),
# so serve.py is loaded by path rather than imported.
SERVE = Path(__file__).resolve().parent.parent / "packaging" / "windows" / "serve.py"
spec = importlib.util.spec_from_file_location("serve", SERVE)
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)

NAME = "checklist.probe.ops.jsonl"
me = f"({os.getpid()})"
ok = True

with tempfile.TemporaryDirectory() as scratch:
    root = Path(scratch)
    folder = serve.Folder(root)
    (root / NAME).write_bytes(b"old\n")

    handle = open(root / NAME, "rb")
    threading.Timer(0.3, handle.close).start()
    account = folder.write(NAME, b"new\n")
    print("held 300 ms:", account, serve.server_timing(account)["Server-Timing"])
    ok &= account["tries"] > 1 and me in account["held"] and (root / NAME).read_bytes() == b"new\n"

    handle = open(root / NAME, "rb")
    try:
        folder.write(NAME, b"never\n")
        print("held for good: the write went through")
        ok = False
    except PermissionError as err:
        print("held for good:", err)
        ok &= "7 tries" in str(err) and me in str(err)
    finally:
        handle.close()
    leftover = sorted(path.name for path in root.iterdir())
    print("left in the folder:", leftover)
    ok &= leftover == [NAME]

print("ok" if ok else "FAIL")
sys.exit(0 if ok else 1)
