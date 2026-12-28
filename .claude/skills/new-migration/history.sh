#!/usr/bin/env bash
# The migrations that ran in the running copy of this checkout. Only reads. Must work with Bash 3.2.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
found=$(docker ps --quiet --filter "label=com.docker.compose.project.config_files=$root/compose.yaml" \
  --filter label=com.docker.compose.service=db)
if [[ -z "$found" ]]; then
  echo "No copy of $root is running. Start it with ./run.sh" >&2
  exit 1
fi
for db in $found; do
  docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$db"
  docker exec "$db" psql --username northgate --dbname northgate --command \
    "select version, description, installed_on::timestamp(0) as ran, success from flyway_schema_history order by installed_rank"
done
