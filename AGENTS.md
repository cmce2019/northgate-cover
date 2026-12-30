# Northgate Cover

Agents quote, issue, endorse and cancel business policies. Spring Boot API in `prueba/src/backend/`, Angular app
in `prueba/src/frontend/`.

## Sources, in order of authority

1. `prueba/ENUNCIADO.md`: client requirements. Never edit it.
2. `prueba/especificacion/`: decisions, spec, HLD, ADRs and `openapi.yaml`.
3. `.claude/rules/`: mandatory code rules. First read those of your files.

## Commands

- `./run.sh` starts everything.
- `./verify.sh` runs all checks, `./verify.sh backend|frontend|architecture|browser` one part.
- `.claude/commands/<name>.md`: `/compile`, `/format`, `/test`, `/start`, `/stop`, `/migrate`, `/load-test`.

First read the skill of your task, `.claude/skills/<name>/SKILL.md`:

- `new-migration`: a table, column, index, constraint or permission changes
- `fast-queries`: a list, search, filter or order changes, or an answer is slow
- `change-api`: an endpoint, payload or error changes
- `troubleshoot-app`: the application does not start or answers with an error
- `test-login`: a test needs an agent, a token or a session that ends
- `steady-browser-test`: a browser test is new, changed or unsteady

Only a person asks for the agent `ux-reviewer`.

## Always

- Business logic: test first, named after its requirement, for example `R03_AC2`.
- Change `openapi.yaml` before the code.
- One small commit per working step. Never push.
- Never weaken a test, an eval or an architecture rule to make a check pass.
- No secrets or real personal data.
- Record real AI mistakes and corrections in `prueba/especificacion/ai-log.md`.
- Chat is terse. Documents start with the point.
- Never hide a failure, risk or skipped check.
- The shell is zsh: quote patterns, as in `--include='*.java'`.
