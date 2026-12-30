# The development harness

AI agents built the stories with `dev-harness`, a plugin for Claude Code made for this work. It is not in this repository, so the process cannot be repeated from here: its results are the commits, the tests and [`ai-log.md`](ai-log.md). **Agents write, scripts decide:** an agent cannot declare its own work finished.

| Part | Does |
|---|---|
| Coordinator, the main session | Starts the agents. The person talks to it |
| Planner, Claude Opus | Specification, design, ADRs, stories |
| Verifier, Claude Opus | Acceptance tests before the code, then the review |
| Developer, Claude Sonnet | One story, test-first. Cannot change those tests |
| Scripts and hooks | Keep the state, run the checks, merge, limit the agents |

A story goes through `draft`, `specified`, `ready`, `building`, `verifying` and `done`:

- The new tests must fail before the code exists.
- Every check must pass, and the verifier needs evidence for each criterion.
- After three failed attempts it is `parked`.

Each story has its own Git worktree, ports, containers and database. Settings: [`harness.json`](../../harness.json) and [`.claude/`](../../.claude/).

**Limits:** the scripts stop mistakes, not an agent that wants to cheat. A test that cannot fail first needs a declared reason. Some documents were changed outside this way.
