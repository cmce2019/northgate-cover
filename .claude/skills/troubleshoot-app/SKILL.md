---
name: troubleshoot-app
description: Find why the local application does not start, is unhealthy or answers with an error. Use when run.sh fails, a container is unhealthy, or a request gives a 4xx or 5xx that nobody expected.
---
# Find why the application fails

1. From the root of your checkout:

   ```bash
   docker ps --all --filter "label=com.docker.compose.project.config_files=$PWD/compose.yaml"
   ```

2. Read the first error: `docker logs <container> 2>&1 | grep -m1 -iE -A15 'error|exception|failed'`
3. For one request, find its `X-Correlation-Id` in the logs of `web` and both `api`.

- `Migration checksum mismatch`: restore the old migration, write a new one with `new-migration`.
- SQL error while migrating: correct the file, if not in `main`.
- `Schema validation: missing column`: write the migration.
- `its password file ... does not`: only `./run.sh reset` helps, and deletes the data. Ask first.
- `port is already allocated`: `lsof -nP -iTCP:<port> -sTCP:LISTEN`, set another `HARNESS_SLOT`.
- `Could not find a valid Docker environment`: set `DOCKER_HOST` as in `.claude/commands/test.md`.
- `web-1 is unhealthy`: read the logs of `db`, `api`, `web`.
- `read ECONNRESET`: Colima has 1,024 open files. Send at most 50 requests at once.
- `503` after the database starts: wait 10 s. Longer is a fault.

Write a failing test before the correction. Never delete a copy that you did not start.
