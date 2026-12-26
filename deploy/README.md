# Run on Kubernetes

- `deploy/cluster.sh create northgate` runs the whole application in a local `kind` cluster, and prints its address.
- `deploy/cluster.sh delete northgate` deletes the cluster and its images. The data ends with it.
- For local use only: one node, one database, no HTTPS.

## What is needed

Docker (any engine), `kind` 0.33, `kubectl`, `helm`, `git` and `curl`. About 2.5 GiB of memory for Docker, besides what else runs.
The first `create` downloads images and the chart of the gateway.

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

| Message | What to do |
|---|---|
| A cluster exists and this checkout did not create it | Delete it from the checkout that created it. If a `create` was interrupted: `kind delete cluster --name <name>` |
| The job migrations failed | The API was not changed. The message has the command that shows the log |
| The gateway did not accept an object | The message has the reason. A wrong snippet stops every later change of the gateway |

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

- A request gets `400` with HTML when Nginx cannot read its first line or its `Host`, or when a header that is too long comes
  before `Host`. Browsers send `Host` first.
- A body that Nginx cannot read while it passes it on, such as a wrong chunk, gets `400` with HTML: replacing `400` there would
  also replace the errors of the API.
- The limit is counted by the one pod of the gateway. With several, each one would have its own count.
- The page writes no log of its requests. The gateway writes them.
