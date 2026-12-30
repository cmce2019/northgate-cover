---
paths:
  - "extras/deploy/**"
---
# Kubernetes rules

In `extras/deploy/`: `base/` is shared by all environments, `overlays/` has `local` (kind) and `prod`, and `aks/` has its own overlays.

1. Kustomize for our services. Helm only for third-party software.
2. Overlays change only configuration, replicas, resources and image digests. An overlay for AKS may also leave out objects and add its own.
3. Every workload sets CPU and memory requests, a memory limit, and readiness and liveness probes. Liveness never checks external dependencies.
4. Pods meet the `restricted` Pod Security Standard.
5. Gateway API for external traffic: it balances the API pods, Nginx only serves the SPA. Never Ingress NGINX.
6. Network policies deny by default.
7. PostgreSQL and Keycloak run in the cluster only for local use. PostgreSQL also runs in the temporary AKS cluster, only with invented data. Pods finish active requests before stopping.
8. Never commit a real `Secret` ([ADR-006](../../extras/adr/006-secrets.md)).
9. Migrations run as a separate job before the rollout, compatible with the previous version.
10. Agents run `kubectl` only with an explicit `--context kind-northgate`.
