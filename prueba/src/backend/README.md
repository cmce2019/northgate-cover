# The backend

- The Java API, one Maven project for each layer: [the design](../../especificacion/hld.md). To start it: [the main README](../../../README.md#how-to-run-the-tests).
- This file is about its logs: the line of each change, and `./logs.sh`, which puts the log of the API in one file.

Run every command from the root folder of the repository.

## Logs

Each transaction that tries to change a quote or a policy leaves a line in the log of the API, with `"event":"transaction"`, the operation, the outcome and the IDs. The outcome is `COMMITTED` for a saved change, `ROLLED_BACK` for one that ended before its commit, and `UNKNOWN` when the commit failed, so that it may or may not be stored. A request that is rejected before its transaction starts has no such line.

To see the lines, keep the application running, as either agent, and save a change in it, such as a new quote. Then run this. It does not start or restart anything. Without a running application, or without a line, it says so:

```sh
docker ps --quiet --filter "label=com.docker.compose.project.working_dir=$(pwd -P)" --filter label=com.docker.compose.service=api |
  while read -r container; do docker logs "$container" 2>&1; done |
  grep '"event":"transaction"' || echo "No line to show: start the application and save a change, then run this again"
```

A restart that replaces the containers, such as one with a changed setting, starts new logs: a replaced container takes its log with it.

To have the log of the API in one file, `logs/applog.txt`, run one of these. It only reads, and a second call replaces the file. The lines of one instance are in order of time, one instance after the other. It has only the lines of the API: in the local copy, the requests that Nginx refuses, such as `429`, are in the log of the container `web`.

- `./logs.sh`: every API container of the local copy, also a stopped one
- `./logs.sh dev`: every API pod of development in kind

Then, for example:

- The lines of one `correlationId`: `grep '<correlationId>' logs/applog.txt`
- All requests with `403`: `grep '"event":"request".*"status":403' logs/applog.txt`
- The 5 slowest requests, the slowest first, each with its time in front: `grep '"event":"request"' logs/applog.txt | sed -n 's/.*"durationMs":\([0-9]*\).*/\1 &/p' | sort -rn | head -5`
