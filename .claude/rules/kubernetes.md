---
paths:
  - "extras/deploy/**"
---
# Kubernetes rules

```
extras/deploy/
  base/               # manifests shared by all environments, add overlays when needed
  overlays/local/     # kind cluster
```

1. Use Kustomize for our own services. Use Helm only to install third-party software.
2. Overlays change only configuration, replicas, resources and image digests. An overlay for AKS may also leave out objects of the base and add its own, and a test compares its complete list of objects.
3. Every workload sets CPU and memory requests, a memory limit, and readiness and liveness probes.
   Liveness never checks external dependencies.
4. Pods meet the `restricted` Pod Security Standard.
5. Use Gateway API for external traffic. It balances load between API pods; Nginx only serves the SPA. Do not use Ingress NGINX, which is retired.
6. Network policies deny by default and allow only the required traffic.
7. PostgreSQL and Keycloak run in the cluster only for local use. PostgreSQL also runs in the temporary AKS cluster, only with invented data. Pods finish active requests before
   stopping.
8. Never commit a `Secret` with real values. Use the mechanism chosen in the secrets ADR.
9. Database migrations run as a separate job before the rollout, and stay compatible with the
   previous version.
10. Agents run `kubectl` only with an explicit `--context kind-northgate`.
