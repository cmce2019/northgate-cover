#!/usr/bin/env python3
"""Create an empty migration, with a version later than every one in this checkout, and print its path.

Usage: new_migration.py <quoting|policy|app> <description_in_snake_case>
"""
import re
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

VERSION = re.compile(r"V(\d{12})__\w+\.sql")


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("quoting", "policy", "app") or not re.fullmatch(r"[a-z][a-z0-9_]*", sys.argv[2]):
        sys.exit(__doc__)
    module, description = sys.argv[1:]
    # The checkout or worktree of the current folder, not the one of this file.
    root = Path(subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
    folders = [p for p in (root / "prueba/src/backend").glob("**/src/main/resources/db/migration") if "target" not in p.parts]
    if len(folders) != 1:
        sys.exit(f"Expected one folder db/migration, found {len(folders)}")
    # A folder for each module exists only until S20.
    folder = folders[0] / module if (folders[0] / module).is_dir() else folders[0]

    now = datetime.now().replace(second=0, microsecond=0)
    used = [datetime.strptime(m[1], "%Y%m%d%H%M") for p in folders[0].rglob("*.sql") if (m := VERSION.fullmatch(p.name))]
    version = max([now, *(v + timedelta(minutes=1) for v in used)])
    name = description if description.startswith(f"{module}_") else f"{module}_{description}"
    path = folder / f"V{version:%Y%m%d%H%M}__{name}.sql"
    path.write_text("", encoding="utf-8")
    print(path.relative_to(root))


main()
