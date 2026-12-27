# Run on Kubernetes

- `deploy/cluster.sh create northgate` runs the whole application in a local `kind` cluster, and prints its address.
- `deploy/cluster.sh delete northgate` deletes the cluster and its images. The data ends with it.
- For local use only: one node, one database, no HTTPS.

## What is needed

Docker (any engine), `kind` 0.33, `kubectl`, `helm`, `git`, `curl` and `perl`. At least 2,500 MiB of memory for Docker, besides
what else runs. Colima has 2 GiB when nobody says more. The first `create` downloads images and the chart of the gateway.

## Commands

| Command | What it does |
|---|---|
| `deploy/cluster.sh create <name>` | Creates the cluster if there is none, builds the images, runs the migrations and starts everything. A second time it keeps the data, the passwords and the port |
| `deploy/cluster.sh delete <name>` | Deletes the cluster, our images of it and its two files in `.local/`. Without a cluster it only removes what is left |

The port is 28080, plus `HARNESS_SLOT` if it is set. The access to the cluster is in `.local/kind-<name>.kubeconfig`, never in
`~/.kube/config`:

```sh
k() { kubectl --kubeconfig .local/kind-northgate.kubeconfig --context kind-northgate --namespace northgate "$@"; }
k get pods
k logs job/migrations
```

The demo agents `agent-a` and `agent-b` have passwords that the first `create` makes at random
([ADR-006](../prueba/especificacion/adr/006-secrets.md)). To see one:

```sh
k get secret northgate-passwords --output 'jsonpath={.data.AGENT_A_PASSWORD}' | base64 -d
```

## When something fails

**One rule: run the same command again.** `create` finishes the work and keeps the data and the passwords, and `delete` finishes
deleting. If `create` fails again in the same way and the reason cannot be corrected: `delete`, then `create`, which loses the data.

| What happened | What to do |
|---|---|
| Error, Ctrl-C, closed terminal or kill, in any step of `create` or `delete` | Run the same command again |
| `create` stopped before the cluster was complete | `create` again. It says that it deletes this cluster, which has no data, and creates it again |
| "Docker may still be removing the old cluster" | Wait. Docker goes on with a removal after Ctrl-C or a kill, and the command waits for it, at most 60 s |
| "Docker still shows the old container ... after 60 s" | Run the same command again. If it stays: `docker rm --force --volumes <name>-control-plane` |
| "Docker does not describe the container" | Run the same command again. Do not remove that container by hand: it can have data |
| Another `create` or `delete` of this checkout is still running | Wait until it has ended. After a kill of only the script, its `helm` can go on for 5 minutes |
| Docker does not answer | Start it, or correct `DOCKER_HOST` |
| Another program uses the port | `lsof -nP -iTCP:<port> -sTCP:LISTEN` names it. Stop it, or set another `HARNESS_SLOT` if there is no cluster yet |
| Docker has less than 2,500 MiB of memory | Give it more. With Colima: `colima stop`, then `colima start --memory 4` |
| A workload does not become ready | The list of pods above the message often says why: `OOMKilled`, `Pending` or `ErrImagePull` |
| No network | `create` again when it is back |
| The job migrations failed | The API was not changed. The message has the command that shows the log. Correct the data, then `create` |
| The gateway did not accept an object | The message has the reason. A wrong snippet stops every later change of the gateway |
| Docker or the machine started again | It works by itself. If not, `create` |
| `.local/` is gone | `create` and `delete` work. If a `create` was also killed before its cluster was complete: `delete`, then `create` |
| Another checkout created the cluster | Run `delete` there. If that checkout was moved or deleted: `kind delete cluster --name <name>` |
| `DOCKER_HOST` names another Docker than before | The first cluster keeps its data, but the command does not see it there: use the Docker that created the cluster |

While a cluster works, nothing watches its port: a program that takes it later answers at the address until `create` runs again.

The images have the commit in their tag. A change that is not committed is built, but its pods are not replaced.

## Folders

| Folder | What is in it |
|---|---|
| `gateway/` | Gateway API 1.7.0 and the values of the chart of NGINX Gateway Fabric 2.9.2 |
| `base/` | The manifests. The label `northgate.dev/step` says when `cluster.sh` applies each one |
| `overlays/local/` | The configuration of `kind` and the images of this machine |

`base/snippets.yaml` does in the gateway what `prueba/src/frontend/nginx/default.conf` does with Compose. A change of an
error, a limit or an address of the login changes both.

## Known differences with Compose

- **The login in a browser may fail in the cluster, and always fails in Safari. Use `./run.sh` to work with the pages.**
  Requests with a token work.
- **A new login just after an update can get `401` from the API once,** and works some seconds later: Keycloak makes new keys
  at each start.
- **Errors with HTML,** from the default server of the gateway, which answers before it knows the `Host`. Compose gives `400`
  `MALFORMED_REQUEST`, except in the last row. No browser sends these, except an address that is too long.

  | Request | Gateway |
  |---|---|
  | A first line or a `Host` that Nginx cannot read, or a header that is too long before `Host` | `400` |
  | An address of more than about 8 kB | `414` |
  | `HTTP/2.0` or `HTTP/9` in the first line | `505` |
  | `HTTP/1.0` without `Host` | `404`. Compose serves it |

- A body that Nginx cannot read while it passes it on, such as a wrong chunk, gets `400` with HTML: replacing `400` there would
  also replace the errors of the API.
- **One gateway pod.** When it is deleted or its node starts again, nothing answers for about 15 s.
- **Without the database, every address below `/api` gives `503`,** also the health: the API pods are not ready without it. The
  page and the login still open.
- The limit is counted by the one pod of the gateway. With several, each one would have its own count.
- It is not high availability: one node and one database.
- The page writes no log of its requests. The gateway writes them.
