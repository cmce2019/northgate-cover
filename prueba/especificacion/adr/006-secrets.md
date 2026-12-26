# ADR-006: Passwords are created at random inside each cluster

**Status:** accepted on 2026-12-26, built in E06.

## Context

The repository is public. Each local cluster needs a password for the owner of the database, one for the user of the backend and, for Keycloak, one for each demo agent. Argo CD (E09) reads the manifests from Git, and Git must not have a password.

## Decision

- The command that creates the cluster creates the passwords, 24 random bytes each, and saves them as a Kubernetes `Secret`. This happens before anything that uses them starts.
- If the `Secret` exists, the command keeps it. A new password would not open the database that is already there.
- `deploy/` only has the name of the `Secret` and of its keys. No password is in Git, an image, the output, a log or the arguments of a program.
- One command shows the passwords of the two demo agents, only when somebody asks for them (E21).
- Argo CD does not manage the `Secret`: it is not in the manifests, so Argo CD neither changes nor deletes it.
- Each cluster has its own passwords. Nothing copies them from one to another.
- In Azure the same rule holds with Key Vault (E20, ADR-009).

## Rejected

| Option | Why |
|---|---|
| Sealed Secrets | The encrypted value in Git only opens with the key of one cluster. A new cluster needs a new value and a commit, and there is one more program to operate |
| SOPS | A key outside Git that somebody must keep and share, for passwords that nobody needs to know |
| External Secrets | Needs a store of secrets outside the cluster. A Mac has none |
| `secretGenerator` of Kustomize | Reads the password from a file or from Git, and Argo CD has neither the file nor the right to have it in Git |

## Consequences

- Nobody has to know, keep or send a password.
- The passwords end with the cluster, and so does the database, whose volume is inside it. Nothing else is lost.
- A `Secret` is not encrypted inside the cluster: whoever manages the cluster can read it. Here that is the person who owns the Mac.
- Changing a password is a manual step: change it in PostgreSQL and in the `Secret`, or create the cluster again.

## Reconsider when

Several people share a cluster, a cluster must be created again with its old data, or real data is kept. Then External Secrets with a store such as Key Vault.
