# ADR-005: Docker Compose

**Accepted.** `./run.sh` starts Nginx, two API instances, PostgreSQL and Keycloak.

**Why:** a reviewer starts everything with one command, and needs only Docker.

| Rejected | Why |
|---|---|
| Kubernetes only | A reviewer may not have a cluster |
| Processes on the host | Needs exact versions of Java, Node and PostgreSQL |

**Cost:** Compose does not restart on another machine or update without a pause.

**Reconsider when** there is a production deployment.
