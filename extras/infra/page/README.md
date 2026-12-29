# The page with the backend in Azure

- Starts only the Angular page and its Nginx on this machine. `/api/` goes over TLS to the backend of [`../container-apps/`](../README.md), and the login is the one of Entra ID.
- The login with the real Entra ID worked on 2026-12-28, without a backend. **With a backend in Azure this folder was not tried:** only with a simulated one.
- Use only invented data. The address that you open goes to Microsoft with the login, also the text of a search in it.
- It needs only Docker. Docker has to see the folder of the repository, because Compose mounts a file from it: with Colima that is a folder below your home folder.

## Settings

Write them in the new file `extras/infra/page/.env`, which Git does not get:

```sh
API_HOST=api.example.com
LOGIN_TENANT=00000000-0000-0000-0000-000000000000
WEB_CLIENT_ID=00000000-0000-0000-0000-000000000000
API_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

| Setting | Value |
|---|---|
| `API_HOST` | The host of the backend, without `https://`. The command below prints it |
| `LOGIN_TENANT` | ID of the tenant: "Directory (tenant) ID" |
| `WEB_CLIENT_ID` | "Application (client) ID" of `northgate-web` |
| `API_CLIENT_ID` | "Application (client) ID" of `northgate-api` |

The command for `API_HOST`, from the root of the repository:

```sh
(cd extras/infra/container-apps && terraform output -raw api_url) | sed 's|https://||'; echo
```

The IDs are in the Microsoft Entra admin center, under "App registrations", in "Overview" of each application. To register them, see "What a person needs" in [`../README.md`](../README.md).

In Entra ID, `northgate-web` needs the redirect `http://localhost:8080/` of the type **SPA**.

## Start and stop

Entra ID knows only the address `http://localhost:8080/`, so the local application has to leave that port. From the root of the repository:

```sh
./run.sh stop
docker compose --file extras/infra/page/compose.yaml up --detach --wait --build
```

`up` can take 3 minutes before it says `unhealthy`. Do not stop it.

Then open `http://localhost:8080/`. The backend must answer from your address: it must be in `allowed_addresses`. To stop:

```sh
docker compose --file extras/infra/page/compose.yaml down
```

When nobody needs the page any more, delete its image and then its settings. Keep this order: without `.env`, Compose refuses `down`.

```sh
docker compose --file extras/infra/page/compose.yaml down --rmi local && rm extras/infra/page/.env
```

## If it does not work

- `up` ends with `unhealthy`: the page runs, and the backend did not answer. Check `API_HOST`, your address in `allowed_addresses`, and the backend ("See" in [`../README.md`](../README.md)). The page answers `503` as long as it cannot reach it, also for a certificate that is not the one of `API_HOST`.
- The log of Nginx: `docker compose --file extras/infra/page/compose.yaml logs web`. It has no address of a client, no query and no token.
- `up` ends and the container has `Exited`: look at the log of Nginx (above). `invalid host in upstream` means that `API_HOST` has `https://` or a `/`, `invalid port in upstream` that it has a port, and `invalid parameter` that it has a space. The command with `exec web` cannot work then.
- Not even `http://localhost:8080/` answers, and the container runs: Docker does not see the folder of the repository, so Nginx has no configuration.
- The login works, and the page says at once `Your session has ended. Log in again to continue.`, also after a new login: the API refuses the token. Check in this order: `requestedAccessTokenVersion` of `northgate-api` is `2`; `login_audience` is the ID of `northgate-api`, without `api://`; `login_issuer` ends in `/v2.0`. After a change in Entra ID, log in again. After a change in `terraform.tfvars`, do the three steps of [`../README.md`](../README.md). Never paste a token into a web page to look at it.
- `Logging out…` stays: reload the page. If the application opens again, the session at Microsoft was still open: press `Log out` again.
- Compose says that a variable is missing: it is missing or empty in `extras/infra/page/.env`. A file from before the folder moved is [still in the old one](../README.md#used-terraform-here-before-this-folder-moved).
- In that log, `upstreamStatus` `502` means that nobody answers or that the certificate is refused, and `504` that the answer took too long. This command names the reason, with the same authorities as Nginx and without a token. It prints nothing when the backend can be reached:

  ```sh
  docker compose --file extras/infra/page/compose.yaml exec web \
    sh -c 'curl --silent --show-error --max-time 15 --output /dev/null "https://$API_HOST/api/v1/health"'
  ```
