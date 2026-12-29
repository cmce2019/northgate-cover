#!/usr/bin/env python3
"""Claude Code hook: format and lint of the Angular files an agent writes.

edit    PostToolUse of Edit and Write: checks that file.
finish  SubagentStop: checks every file a developer changed in its worktree, also the ones written from the shell.

Exit code 2 gives the text in stderr to the agent. These checks only answer early: ./verify.sh decides.
"""
import collections
import json
import os
import re
import subprocess
import sys
from pathlib import Path

FRONTEND = "prueba/src/frontend"
# Its unit tests. The folder has settings of its own for both tools, and uses the programs of the page.
TESTS = "prueba/tests/frontend"
FORMATTED = {".ts", ".html", ".css"}
LINTED = {".ts", ".html"}


def git(tree, *args):
    result = subprocess.run(["git", "-C", str(tree), *args], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ""


def ours(tree, name):
    """Handwritten sources and tests that still exist. src/app/api/ is generated."""
    return (name.startswith((f"{FRONTEND}/src/", f"{TESTS}/")) and not name.startswith(f"{FRONTEND}/src/app/api/")
            and Path(name).suffix in FORMATTED and (tree / name).is_file())


def problems(tree, names):
    """Each tool runs in the folder of the files, because it finds its settings there."""
    return "".join(problems_in(tree, folder, [n for n in names if n.startswith(f"{folder}/")]) for folder in (FRONTEND, TESTS))


def problems_in(tree, part, names):
    folder = tree / part
    tools = tree / FRONTEND / "node_modules/.bin"
    if not names or not (tools / "eslint").exists() or not (tools / "prettier").exists():
        return ""
    files = [str(Path(n).relative_to(part)) for n in names]
    linted = [f for f in files if Path(f).suffix in LINTED]
    commands = [[str(tools / "prettier"), "--list-different", *files]]
    if linted:
        commands.append([str(tools / "eslint"), *linted])
    text = ""
    for command in commands:
        result = subprocess.run(command, cwd=folder, capture_output=True, text=True)
        if result.returncode:
            title = "Wrong format. Correct it with `npx prettier --write <file>`" if "prettier" in command[0] else "Lint"
            text += f"{title}, in {folder}:\n{(result.stdout + result.stderr).strip()}\n"
    return text


def developer_changes(event):
    """The worktree of a developer that wants to finish, and the files it changed. Also used by java_quality.py."""
    # stop_hook_active: it was already told once. It must be able to report that it is blocked.
    if event.get("stop_hook_active") or not str(event.get("agent_type", "")).endswith("developer"):
        return None, []
    root = Path(os.environ["CLAUDE_PROJECT_DIR"])
    transcript = Path(event.get("agent_transcript_path") or "")
    if not transcript.is_file():
        return None, []
    # The worktree it was given is the one it names most.
    seen = collections.Counter(re.findall(r"\.worktrees/([\w-]+)", transcript.read_text(encoding="utf-8")))
    tree = root / ".worktrees" / seen.most_common(1)[0][0] if seen else root
    if not tree.is_dir():
        return None, []
    base = git(tree, "merge-base", "main", "HEAD") or "HEAD"
    names = git(tree, "diff", "--name-only", base) + "\n" + git(tree, "ls-files", "--others", "--exclude-standard")
    return tree, sorted(set(names.split()))


def edited_file(event):
    """The repository or worktree of the file that was edited, and its name there."""
    path = Path(os.path.realpath(os.path.join(event.get("cwd", "."), event.get("tool_input", {}).get("file_path") or "")))
    tree = git(path.parent, "rev-parse", "--show-toplevel")
    if not tree or Path(tree) not in path.parents:
        return None, []
    return Path(tree), [path.relative_to(tree).as_posix()]


def main(check):
    """check(tree, names, mode) returns the text for the agent, empty when everything is right."""
    mode = sys.argv[1]
    tree, names = {"edit": edited_file, "finish": developer_changes}[mode](json.load(sys.stdin))
    found = check(tree, names, mode) if tree else ""
    if found:
        print(found, file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main(lambda tree, names, mode: problems(tree, [n for n in names if ours(tree, n)]))
