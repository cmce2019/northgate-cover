---
paths:
  - "**/Dockerfile*"
  - "**/.dockerignore"
  - "**/compose*.yaml"
---
# Container rules

1. Only the Docker CLI and open source engines. Never require Docker Desktop.
2. Scripts use `docker` and `docker compose` with any socket. Never hardcode its path.
3. Nginx is the only published port. It serves the SPA, routes `/api` and Keycloak, limits requests and balances the API instances.
4. Multi-stage builds. No JDK, Maven, Node or source code in runtime images.
5. Non-root user, read-only root filesystem.
6. Pin base images by version and digest. Never `latest`.
7. One Dockerfile for every environment. Configuration comes from outside.
8. No secrets in images, build arguments or `compose.yaml`.
9. The frontend image serves only static files and loads its configuration at runtime.
10. Tag images with the Git commit SHA.
11. `compose.yaml` runs the whole application with one command: database, Keycloak, two API instances and Nginx.
