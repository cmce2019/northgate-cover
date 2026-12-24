# ADR-005: Docker Compose as the main way to run

**Status:** accepted

## Context

A reviewer must start everything with one command and may not have a cluster.

## Decision

`./run.sh` starts Compose: Nginx, two API instances, PostgreSQL, and Keycloak from E04. Kubernetes is only for the production-like environment (ADR-007), at level 2, using the same images.

## Rejected

| Option | Why |
|---|---|
| Kubernetes only | A reviewer may not have a cluster |
| Processes on the host | Needs exact versions of Java, Node and PostgreSQL |

## Consequences

- Only Docker is needed to run. Java and Node are also needed to verify
- Compose does not restart on another machine or update without a pause

## Reconsider when

There is a production deployment.
