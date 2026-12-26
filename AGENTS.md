# Northgate Cover

Agents quote, issue, endorse and cancel small business policies. Java and Spring Boot API in
`prueba/src/backend/`, Angular app in `prueba/src/frontend/`.

## Sources, in order of authority

1. `prueba/ENUNCIADO.md`: client requirements. Never edit it.
2. `prueba/especificacion/`: decisions, spec, HLD, ADRs and `openapi.yaml`
3. `.claude/rules/`: mandatory code rules. Read the ones that match your files before planning, editing or
   reviewing.

## Commands

- `./run.sh`: starts everything with Docker Compose
- `./verify.sh`: all checks. `./verify.sh backend|frontend|architecture` runs one part

Commands run one thing, in `.claude/commands/<name>.md`. Use them instead of guessing the options of a tool:

| Command | For |
|---|---|
| `/compile`, `/format` | Compile, or correct the format |
| `/test` | The tests of one story, one class, one browser test, one part or everything |
| `/start`, `/stop` | The local copy of the application |
| `/migrate` | Apply the migrations and see which ones ran |
| `/load-test` | Speed with many rows and users, in a temporary copy |

Skills explain work that repeats and is easy to get wrong, in `.claude/skills/<name>/SKILL.md`. Read the one of your task before you start:

| Skill | When |
|---|---|
| `new-migration` | A table, column, index, constraint or permission changes |
| `fast-queries` | A list, search, filter or order changes, or an answer is slow |
| `change-api` | An endpoint, a payload or an error code changes |
| `troubleshoot-app` | The application does not start, or answers with an error |
| `test-login` | A test or a trial needs an agent, a token, or a session that ends |
| `steady-browser-test` | A browser test is new or changed, or fails only sometimes |

The agent `ux-reviewer`, in `.claude/agents/`, judges how clear the running application is. Only a person asks for it. It reports and blocks nothing.

## Always

- Tests first. Name the requirement they cover, for example `R03_AC2`.
- Change `openapi.yaml` before the code on either side.
- Small commits, one per working step. Never push.
- Never weaken a test, an eval or an architecture rule to make a check pass.
- No secrets or real personal data.
- Record AI mistakes and human corrections in `prueba/especificacion/ai-log.md`. Only what really
  happened.
- Chat is terse. Documents start with a TL;DR of at most 3 bullets.
- Never hide a failure, a risk or a skipped check.
- The shell is zsh: quote every pattern, for example `grep -r --include='*.java'`.
