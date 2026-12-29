#!/usr/bin/env bash
# Format, terraform validate and terraform test of the three folders, with simulated providers. Needs only Docker: no
# Terraform and no Azure account. Docker is the one of DOCKER_HOST or of the current context. Must work with Bash 3.2.
set -euo pipefail

cd "$(dirname "$0")"

# cacheonly: the result is only that each step passes, so no image is kept. plain: the whole text of an error.
exec docker build --progress=plain --output type=cacheonly .
