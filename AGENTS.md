# Northgate Cover

Agents quote, issue, endorse and cancel small business policies. Java and Spring Boot API in
`prueba/src/backend/`, Angular app in `prueba/src/frontend/`.

## Sources, in order of authority

1. `prueba/ENUNCIADO.md`: client requirements. Never edit it.
2. `prueba/especificacion/`: decisions, spec, HLD, ADRs and `openapi.yaml`
3. `.claude/rules/`: mandatory code rules. Read the ones that match your files before planning, editing or
   reviewing.

## Commands

The first enabler creates them.

- `./run.sh`: starts everything with Docker Compose
- `./verify.sh`: all checks. `./verify.sh backend|frontend|architecture` runs one part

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
