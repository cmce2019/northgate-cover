---
name: steady-browser-test
description: Use when a Playwright test in prueba/tests/e2e is new or changed, fails only sometimes, passes alone but fails in verify.sh, or before calling a failure flaky.
---
# Prove that a browser test is steady

A test that fails sometimes with correct code costs a complete round of checks for every story. From the root of your checkout or worktree,
with your environment file if you were given one (`. <file> && ...`):

```bash
T=.claude/skills/steady-browser-test/browser-test.sh
bash $T --keep tests/quotes/list.spec.ts -g R07_AC8   # while you write it
bash $T --repeat 10 tests/quotes/list.spec.ts         # at normal speed
bash $T --busy --repeat 10 tests/quotes/list.spec.ts  # with half a CPU for each container of this copy
```

- The script starts a copy of the application of its own at port 18080 + `HARNESS_SLOT`, with the code of this checkout, and deletes it at the end.
- `./verify.sh` uses the same copy, so never run both at once. After `--keep`, delete it with `NORTHGATE_VERIFY=1 ./run.sh reset`.
- Never slow down the whole machine, for example with `yes`: other stories are being checked on it.
- `run.spec.ts`, `errors/own-copy.spec.ts` and `readme/commands.spec.ts` start more copies, so `--busy` does not slow those down.

## When it fails

Read the first failure and open its trace. `npx playwright show-trace <file>`, or unzip it and read the requests. Tests with a password or a token have no trace, because
it would hold them: read the message, and the logs of the containers with `--keep`.

| What the trace shows | Cause | Correction |
|---|---|---|
| The value was read once, and was right a moment later | The test does not wait | `expect(locator)...` or `expect.poll`, never `innerText()` or `count()` with a plain `expect` |
| `waitForTimeout`, or a moment that the test assumes | It waits for a time | Wait for the state that makes the next step possible |
| Another test changed the data | They share data | Its own name or number in the data, and look only for that |
| The answer had not arrived when the 5 s ended, only with `--busy` | The copy was slow | Nothing in the application. Give a longer `timeout` to that one `expect`, and only if the answer comes later |
| The answer had arrived, and the page is still wrong | **A fault of the application** | Report it, or correct the code. Never the test |

It is steady when both runs with `--repeat 10` pass. Then prove that it can fail: for each test, break in the code what it checks,
run it with the script without options, see it fail for that reason, and undo the change (`git diff` shows none). Never use `retries`, and never run it
again until it passes. Report how many runs you made and how many failed.
