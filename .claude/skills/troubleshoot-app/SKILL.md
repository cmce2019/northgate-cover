---
name: troubleshoot-app
description: Find why the local application does not start, is unhealthy or answers with an error. Use when run.sh fails, a container is unhealthy, or a request gives a 4xx or 5xx that nobody expected.
---
# Find why the application fails

Look before you change anything. From the root of your checkout or worktree:

1. Which containers are there, and which one failed:

   ```bash
   docker ps --all --filter "label=com.docker.compose.project.config_files=$PWD/compose.yaml"
   ```

2. Read the first error, not the last: `docker logs <container> 2>&1 | grep -m1 -iE -A15 'error|exception|failed'`
3. For one request, take `X-Correlation-Id` from its answer and look for it in the logs of `web` and of both `api` containers. Any of the two may have answered.

| Message | Cause | What to do |
|---|---|---|
| `Migration checksum mismatch` | Somebody changed a migration that had already run | Undo that change, and write a new one with `new-migration` |
| An SQL error while migrating | The new migration is wrong. PostgreSQL undid all of it | Correct the file, if it is not in `main` yet |
| `Schema validation: missing column` | The entity changed and the migration did not | Write the migration |
| `its password file ... does not` | The database of this copy exists without its password | Only a new copy works, and that deletes its data: ask first |
| `port is already allocated` | Another copy or program has the port | Set another `HARNESS_SLOT` |
| `Could not find a valid Docker environment`, in a Java test | Testcontainers does not know where Docker is, as with Colima | Set `DOCKER_HOST` as in `.claude/commands/test.md` |
| `web-1 is unhealthy` | `web` asks the API for its health, so the fault is often in `api` or `db` | Read the logs of `db`, then `api`, then `web` |
| `read ECONNRESET` with many requests at once | The port forwarder of Colima has at most 1,024 open files, shared by every copy | Fewer at once, for example 50. It is not a fault of the application |
| The address answers, but with another page | A program of the Mac has the same port | `lsof -nP -iTCP:<port> -sTCP:LISTEN`, and another `HARNESS_SLOT` |
| `503` for a few seconds after the database starts | Each API finds the database by itself | Wait 10 s. It is a fault only if it stays |

- Find the cause, write a test that fails because of it, and then correct it. Starting again is not a correction.
- Never delete a copy that you did not start. `./run.sh reset` deletes the data.
