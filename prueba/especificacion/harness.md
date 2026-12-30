# The development harness

- AI agents built the stories of this repository with `dev-harness`, a plugin for Claude Code that was made for this work, also with Claude Code.
- **Agents write, scripts decide:** an agent cannot declare its own work finished.
- Its agents also use skills of the plugin Superpowers, for test-first work, plans and finding the cause of a failure.
- The plugin is not in this repository and knows nothing about insurance. What it needs to know about this product is in [`harness.json`](../../harness.json) and [`.claude/`](../../.claude/).

## Parts

| Part | Model | What it does |
|---|---|---|
| Coordinator | The main session of Claude Code | Starts the agents and follows what the scripts answer. The person talks to it |
| Planner | Claude Opus | Writes the specification, the design, the ADRs and the stories |
| Verifier | Claude Opus | Writes the acceptance tests before the code. After it, reviews the code and uses the running application |
| Developer | Claude Sonnet | Builds one story, test-first, and cannot change the acceptance tests |
| Scripts in Python | None | Hold the state, create the worktrees, run the checks and merge |
| Hooks | None | Limit the turns of an agent, and keep a developer inside the worktree of the story |

## The way of a story

| State | Who works | What the script asks before the next state |
|---|---|---|
| `draft` | Planner | Each criterion and the paths that the story may change are written down |
| `specified` | Verifier | Each criterion has a test, and nothing but tests was changed. Then the tests are sealed |
| `ready` | Nobody | The stories it depends on are done, no story in work changes the same paths, and the new tests fail, because the code does not exist yet |
| `building` | Developer | The sealed tests are unchanged, no other path was changed, and every check passes |
| `verifying` | Verifier | A verdict for exactly this commit, with evidence for each criterion |
| `done` | | Merged into `main`, one story at a time |

After three failed attempts at a step, a story is `parked` with its cause, and the others continue.

## Why it is built like this

- **Stories at the same time:** each one has its own Git worktree, ports, containers and database.
- **The author does not judge the work:** another agent writes the acceptance tests and reviews the code.
- **A run can stop at any moment:** the state is in files, so a new session continues.
- **The planner decides** what the specification leaves open and records it. The person can change it, and must approve changes of the protected tests and of the setup in `.claude/`.

**Limits:** the scripts stop mistakes and shortcuts, not an agent that wants to cheat. A test that cannot fail first is accepted if the story declares it with a reason. Some documents, such as the README, were also changed outside this way.
