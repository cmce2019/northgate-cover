# ADR-006: Passwords are created at random inside each cluster

**Status:** accepted

## Decision

The script that creates a cluster also creates its passwords, 24 random bytes each, in a Kubernetes `Secret`. If the `Secret` exists, it stays. No password is in Git, an image, a log or an argument of a program.

## Rejected

- Sealed Secrets: a new value and commit for each cluster
- SOPS: somebody must keep a key
- External Secrets: needs a store outside the cluster
- `secretGenerator` of Kustomize: needs the password in a file or Git

## Consequences

- The passwords and the database end with the cluster
- Whoever manages the cluster can read them

## Reconsider when

Real data is kept, or several people share a cluster.
