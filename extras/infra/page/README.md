# The page with the login of Entra ID

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

- Starts only the page and its Nginx on this machine. The login is Entra ID, and `/api/` goes over TLS to `API_HOST`.
- Use it to try the login. The backend on AKS has no public address, so this page cannot reach it: [`aks.sh`](../../deploy/aks/README.md) can.
- The login worked with the real Entra ID on 2026-12-28. **Never tried with a backend in Azure,** only with a simulated one.
- Use only invented data: the address that you open goes to Microsoft with the login.

## Settings

Write the new file `extras/infra/page/.env`, which Git ignores:

```sh
API_HOST=backend.invalid
LOGIN_TENANT=00000000-0000-0000-0000-000000000000
WEB_CLIENT_ID=00000000-0000-0000-0000-000000000000
API_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

`API_HOST` has no `https://`. The IDs are in the Microsoft Entra admin center: the tenant, `northgate-web` and `northgate-api`, from [What a person needs](../README.md#what-a-person-needs).

## Start and stop

From the root of the repository. The port has to be 8080:

```sh
./run.sh stop
docker compose --file extras/infra/page/compose.yaml up --detach --wait --build
```

Without a backend, `up` ends with `unhealthy` after up to 3 minutes. That is right: open `http://localhost:8080/` and log in. The page then says `The service is not available. Try again in a moment.`

To stop, and delete the image and the settings:

```sh
docker compose --file extras/infra/page/compose.yaml down --rmi local && rm extras/infra/page/.env
```

## If it does not work

- The log: `docker compose --file extras/infra/page/compose.yaml logs web`. `invalid host in upstream` means a wrong `API_HOST`.
- No answer at all: Docker cannot see the folder of the repository. With Colima it has to be below your home folder.
- With a backend, `Your session has ended. Log in again to continue.` after each login: `requestedAccessTokenVersion` of `northgate-api` is not `2`.
- Never paste a token into a web page.
