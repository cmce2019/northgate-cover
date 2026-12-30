---
name: steady-browser-test
description: Use when a Playwright test in prueba/tests/e2e is new or changed, fails only sometimes, passes alone but fails in verify.sh, or before calling a failure flaky.
---
# Prove that a browser test is steady

From the root of your checkout:

```bash
T=.claude/skills/steady-browser-test/browser-test.sh
bash $T --keep tests/policies/search.spec.ts -g R06_AC1  # while you write it
bash $T --repeat 10 tests/policies/search.spec.ts
bash $T --busy --repeat 10 tests/policies/search.spec.ts  # half a CPU for each container
```

Steady means that both `--repeat 10` runs pass. Then break the code it checks, see it fail, and undo.

- It uses its own copy, port 18080 + `HARNESS_SLOT`, the same as `./verify.sh`: never run both. After `--keep`: `NORTHGATE_VERIFY=1 ./run.sh reset`.
- Never use `retries`, repeat until it passes, or slow down the whole machine.

## When it fails

Read the first failure and its trace: `npx playwright show-trace <file>`. Tests with a login have none: use the message and the logs, with `--keep`.

- Value read once, too early: `expect(locator)` or `expect.poll`
- `waitForTimeout`: wait for the state
- Another test changed the data: use its own name or number
- Answer after 5 s, only with `--busy`: longer `timeout` for that `expect`
- Answer arrived, page wrong: **a fault of the application.** Never change the test

Report runs and failures.
