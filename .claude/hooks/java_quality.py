#!/usr/bin/env python3
"""Claude Code hook: quality of the Java code an agent writes. Same moments and exit codes as angular_quality.py.

edit    the format of that file.
finish  everything ./verify.sh backend checks before its tests: format, length, complexity, Error Prone and warnings.
"""
import re
import subprocess

from angular_quality import main

BACKEND = "prueba/src/backend"
# src/test: a worktree from before S37 still has its tests there. The format of the tests in acceptance is not checked.
SOURCES = re.compile(rf"({BACKEND}/[^/]+/src/(main|test)/java|prueba/tests/(unit|integration(?!/com/northgate/acceptance/)))/.+\.java")


def problems(tree, names, mode):
    files = [n for n in names if SOURCES.fullmatch(n) and (mode == "finish" or (tree / n).is_file())]
    folder = tree / BACKEND
    pom = folder / "pom.xml"
    # A worktree from before E12 does not have the checks yet.
    if not files or not pom.is_file() or "<id>quality</id>" not in pom.read_text(encoding="utf-8"):
        return ""
    if mode == "edit":
        goal = ["spotless:check", "-DspotlessFiles=" + ",".join(".*/" + re.escape(f) for f in files)]
    else:
        goal = ["compile"]
    result = subprocess.run(["./mvnw", "-B", "-ntp", "-Pquality", *goal], cwd=folder, capture_output=True, text=True)
    if not result.returncode:
        return ""
    output = (result.stdout + result.stderr).splitlines()
    # The lines that name a file say what is wrong. Without one, for example without network, show the errors of Maven.
    lines = [n for n in output if re.match(r"\[(ERROR|WARN\w*)\]", n) and (".java" in n or "@@" in n or re.match(r"\[ERROR\]\s{9}", n))]
    lines = list(dict.fromkeys(lines)) or [n for n in output if n.startswith("[ERROR]")]
    return f"Java quality, in {folder}. To correct the format: ./mvnw -Pquality spotless:apply\n" + "\n".join(lines[:40])


if __name__ == "__main__":
    main(problems)
