---
paths:
  - "**/Dockerfile*"
  - "**/.dockerignore"
  - "**/compose*.yaml"
---
# Container rules

1. Use only the Docker CLI and open source engines. Never require Docker Desktop.
2. Scripts use `docker` and `docker compose` and work with any socket. Never hardcode the socket path.
3. Nginx is the only published port. It serves the SPA, routes `/api` and Keycloak, limits requests and
   balances the API instances.
4. Builds are multi-stage. Runtime images contain no JDK, Maven, Node or source code.
5. Containers run as a non-root user with a read-only root filesystem.
6. Pin base images by version and digest. Never use `latest`.
7. One image runs in every environment. Configuration comes from outside the image.
8. Never put secrets in images, build arguments or `compose.yaml`.
9. The frontend image serves static files only and loads its configuration at runtime.
10. Tag images with the Git commit SHA. CI scans them and fails on fixable critical findings.
11. `compose.yaml` is the main way to run the whole application: database, Keycloak, two API instances and
    Nginx. One command starts it.
