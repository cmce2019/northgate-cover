#!/usr/bin/env python3
"""Claude Code hook: a unit test checks what the code does, never how it is written. Same moments and exit codes as
angular_quality.py. Looks only at the lines that are new since main, so an older test does not stop who edits its file.
"""
import re

from angular_quality import git, main

JAVA = re.compile(r"prueba/(src/backend/[^/]+/src/test/java|tests/unit)/.+\.java")
PAGE = re.compile(r"prueba/(src/frontend/src|tests/frontend)/.+\.spec\.ts")
JAVA_STRUCTURE = [
    (r"\bannotationType\(|\b(get|is)Annotation(s|sByType|Present)?\(", "looks at annotations"),
    (r"\bgetDeclared\w+\(|\bClass\.forName\(|\bgetSimpleName\(|\bgetRecordComponents\(|\bsetAccessible\(", "looks inside a class"),
    (r"\bFiles\.(read\w*|walk\w*|list|lines|find)\(|src/main/", "reads files of the project"),
]
PAGE_STRUCTURE = [
    (r"['\"](node:)?fs(/promises)?['\"]|\?raw['\"]|import\.meta\.glob", "reads files of the project"),
    (r"\bas any\)?\.|\[['\"]\w+['\"]\]\s*\(", "uses private members"),
]


def new_lines(tree, name):
    """(number, text) of each line that main does not have."""
    base = git(tree, "merge-base", "main", "HEAD")
    if not base or not git(tree, "ls-files", "--", name):
        return list(enumerate((tree / name).read_text(encoding="utf-8").splitlines(), 1))
    lines, number = [], 0
    for line in git(tree, "diff", "-U0", base, "--", name).splitlines():
        start = re.match(r"@@ -\S+ \+(\d+)", line)
        if start:
            number = int(start[1])
        elif line.startswith("+") and not line.startswith("+++"):
            lines.append((number, line[1:]))
            number += 1
    return lines


def problems(tree, names, mode):
    found = []
    for name in names:
        rules = JAVA_STRUCTURE if JAVA.fullmatch(name) else PAGE_STRUCTURE if PAGE.fullmatch(name) else []
        if not rules or not (tree / name).is_file():
            continue
        for number, text in new_lines(tree, name):
            if not text.lstrip().startswith(("//", "*", "/*", "import ")) or "fs" in text:
                found += [f"{name}:{number} {what}: {text.strip()[:120]}" for rule, what in rules if re.search(rule, text)]
    if not found:
        return ""
    return ("A unit test checks results, errors and what a person sees, never the structure of the code (.claude/rules/testing.md).\n"
            "Assert the behaviour. If the rule is about structure, it is an architecture test, of the verifier.\n" + "\n".join(found[:20]))


if __name__ == "__main__":
    main(problems)
