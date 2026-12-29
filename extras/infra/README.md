# Azure environment of the backend

- Terraform for [ADR-009](../../prueba/especificacion/adr/009-container-apps.md): `bootstrap/` keeps the state, `container-apps/` runs the backend. `aks/`, a temporary cluster of [ADR-008](../../prueba/especificacion/adr/008-aks-terraform.md), has its own [README](aks/README.md) and uses the same storage for its state. **`container-apps/` has not been applied to Azure yet.** `aks/` was created and deleted twice, on 2026-12-26 and on 2026-12-28, and created once more on 2026-12-28 for the application.
- It costs money while it exists. The page of your machine can use this backend: see [`page/`](page/README.md).
- `./extras/infra/check.sh` checks the three folders with only Docker (with buildx), without an Azure account. `./verify.sh` runs it.

## Used Terraform here before this folder moved

Your values and a few files stay in the old folder `infra` in the root, which Git now hides. The state of AKS and of Container
Apps is in Azure and is not lost: never "Start from zero" for this.

1. End a running page before `git pull`, with the `down` command of the README that you had: the page has a file of the old
   folder mounted. If you have pulled already, do step 2 first, and then `down` of ["Start and stop"](page/README.md#start-and-stop).
2. Move your `*.tfvars`, `errored.tfstate`, `bootstrap/terraform.tfstate` and `page/.env` to the same places in `extras/infra`.
   Move no old plan.
3. For each environment that exists in Azure, connect its folder to the state again: AKS with the block of
   ["Values and state"](aks/README.md#values-and-state), Container Apps with step 5 of ["Prepare"](#prepare).
4. In that folder, if it has an `errored.tfstate`: first `terraform state push errored.tfstate`. Never with `-force`: if
   Terraform refuses the file, stop, because Azure has a newer or another state. Then `terraform plan`. It must say
   `No changes`. If not, also after an `apply` that was cut off, or if it asks for a value: apply nothing and ask for help.

## Resources

| Resource | What it is |
|---|---|
| `bootstrap/`: group `northgate-state` | Stays when the rest is deleted |
| Storage account `stnorthgate<8>` | No anonymous access or shared key, only Entra ID, keeps file versions |
| Container `tfstate` | The states of `container-apps/` and `aks/` |
| `container-apps/`: group `northgate-container-apps` | Holds all below, except the budget |
| Budget `northgate-container-apps` | On the subscription. Warns at 50%, 80% and 100% of the month's real spend |
| Virtual network, two subnets | Container Apps (`/27`) and database (`/28`) |
| Private DNS zone and link | The database's name inside the network |
| PostgreSQL Flexible Server 18 `psql-northgate-<8>` | `B_Standard_B1ms`, 32 GB, no public access, `pg_trgm` allowed |
| Database `northgate` | The tables, which the migrations create |
| Key Vault `kv-northgate-<8>`, two secrets | The passwords of the owner and of the backend |
| Two managed identities and their roles | Backend and migrations, each reading only its secrets |
| Log Analytics `northgate-<8>` | Logs, 30 days, at most 0.5 GB a day |
| Container Apps environment | Profile `Consumption` |
| Container app `northgate-api` | 1 to 2 instances, HTTPS only, only the allowed addresses |
| Job `northgate-migrations` | A person starts it |

In `container-apps/`, the `<8>` characters are new in every creation. Azure adds the group `northgate-container-apps-platform`, with a load balancer and public addresses that it bills. Do not change it.

## Variables of `container-apps/`

| Variable | Default | Value |
|---|---|---|
| `subscription_id` | none | Also the only variable of `bootstrap/` without a default |
| `image` | none | Image of the backend with its digest, `<repository>@sha256:<digest>`. The public one of CI, `ghcr.io/<owner>/<repository>/api@sha256:<digest>`, with the digest of `linux/amd64`. It must be downloadable without a login (["Prepare"](#prepare), step 3) |
| `login_issuer` | none | Issuer of the login. With Entra ID: `https://login.microsoftonline.com/<tenant ID>/v2.0`. The backend reads the keys at the same address with `/discovery/v2.0/keys` in place of `/v2.0` |
| `login_audience` | none | Audience of the tokens. With Entra ID: the ID of the application `northgate-api` |
| `monthly_budget` | none | At least 1, in the currency of the subscription |
| `budget_email` | none | Who the budget warns |
| `allowed_addresses` | none | IPv4 ranges, at most `/24` each. One address is a `/32`, such as `192.0.2.7/32` |
| `location` | `spaincentral` | Region, in both folders |

## What a person needs

- Terraform 1.17.3, the Azure CLI, and Docker with buildx, which looks at the image.
- In Entra ID, two applications. Do these steps in the Microsoft Entra admin center. Each way starts at "Entra ID". The names of the menus were checked on 2026-12-27 in Microsoft's documentation, not in the portal.
  1. "App registrations", "New registration", "Single tenant only": once for `northgate-api`, once for `northgate-web`.
  2. `northgate-api`, "Expose an API": set the Application ID URI to `api://<ID of northgate-api>`. "Add" proposes exactly that. No `/` at the end.
  3. The same page, "Add a scope": `access`. Set "Who can consent" to "Admins and users", or only an administrator can agree.
  4. `northgate-api`, "Manifest": inside `api`, set `requestedAccessTokenVersion` to `2`. With `null` or `1` the API answers `401` to every request.
  5. `northgate-api`, "App roles", "Create app role": "Allowed member types" `Users/Groups`, `agent` in "Value" and not only in "Display name", then "Apply".
  6. `northgate-web`, "Authentication", tab "Redirect URI configuration", "Add Redirect URI", "Single-page application" (the type **SPA**): `http://localhost:8080/`, then "Configure".
  7. `northgate-web`, "API permissions", "Add a permission", "My APIs", `northgate-api`, "Delegated permissions", `access`, "Add permissions". If `northgate-api` is not in the list, make yourself owner of both applications ("Owners").
  8. "Enterprise apps", "All applications", `northgate-api`, "Users and groups", "Add user/group": the person, then the role `agent`, then "Assign". Do this for each person who uses the page.
  9. The IDs: "Overview" of each application has its "Application (client) ID". The tenant ID is in "Entra ID", "Overview", "Properties", "Tenant ID".
- The role `Owner` on the subscription, or `Contributor` with `User Access Administrator`: it creates role assignments.
- A login on the subscription of `subscription_id`:

  ```sh
  az login
  az account set --subscription '<subscription ID>'
  ```

- The resource providers, registered once. If Azure asks for another one, register it too.

  ```sh
  for namespace in Microsoft.App Microsoft.Authorization Microsoft.Consumption Microsoft.DBforPostgreSQL \
    Microsoft.KeyVault Microsoft.ManagedIdentity Microsoft.Network Microsoft.OperationalInsights Microsoft.Storage; do
    az provider register --namespace "$namespace" --wait
  done
  ```

- A region with the database. This list must have `Standard_B1ms`:

  ```sh
  az postgres flexible-server list-skus --location spaincentral --output json
  ```

  Azure's table of regions, which names only a newer series, does not decide. If it is missing, find a region with it (West Europe has the mark) and set `location` in `terraform.tfvars`. If only creating fails: `terraform destroy`, change `location`, create again. The state stays where it is.

Git ignores `*.tfvars`, plans, states and `.terraform/`. Keep your values only there.

## Prepare

The commands start at the root of the repository. A second person does all of this except step 1, with the `terraform.tfvars` values of the first one.

1. The storage of the state, once. Its local state is not needed again: the storage's name comes from Azure.

   ```sh
   cd extras/infra/bootstrap
   terraform init
   terraform apply -var 'subscription_id=<subscription ID>'
   ```

   After an error or a stop, apply again. If it says `already exists` or `cannot be destroyed`, and the group `northgate-container-apps` or `northgate-aks` exists, the storage is there: go on. Without both groups: delete the state as in "The state too", in "Delete", and start again.

2. Two permissions for you, which can take 10 minutes to work. "Already exists" is fine here.

   ```sh
   account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
   me=$(az ad signed-in-user show --query id --output tsv)
   az role assignment create --role 'Storage Blob Data Contributor' --assignee "$me" \
     --scope "$(az storage account show --resource-group northgate-state --name "$account" --query id --output tsv)"
   az role assignment create --role 'Key Vault Secrets Officer' --assignee "$me" \
     --scope '/subscriptions/<subscription ID>'
   ```

3. The image, also for each new version. CI publishes it for each commit of `main` (the workflow `publish`, [E08](../../prueba/especificacion/stories/E08.md)), and nobody builds it again. Take a commit that has E13: the migrations of an older image fail in Azure. At the root of the repository, on the commit of that green run:

   ```sh
   commit=$(git rev-parse HEAD)
   repository='ghcr.io/<owner>/<repository>/api'
   docker logout ghcr.io
   docker buildx imagetools inspect "$repository:main-$commit-amd64" --format '{{.Manifest.Digest}} {{.Manifest.MediaType}}'
   ```

   - Before you run it, replace `<owner>/<repository>` with the one in the address of the repository on GitHub, in lower case. `image` is then `ghcr.io/<owner>/<repository>/api@sha256:<digest>`.
   - Without the logout the command can work although the package is still private, and Azure would fail.
   - The tag ends in `-amd64`, because Container Apps runs only `linux/amd64`. The digest in the summary of the run is the one of the index of both processors: do not take that one.
   - If the second word has `index` or `list`: the same command without `--format`, and the digest of the entry with `Platform: linux/amd64`.
   - If the package is still private: [E08](../../prueba/especificacion/stories/E08.md), "A person does this", step 3.

   The published images of production ran in a local cluster on 2026-12-27, and those of `deployed/dev` in a local cluster
   and on AKS on 2026-12-28. None has been started on Azure Container Apps yet.

4. Write your values in the new file `extras/infra/container-apps/terraform.tfvars`:

   ```hcl
   subscription_id   = "<subscription ID>"
   image             = "ghcr.io/<owner>/<repository>/api@sha256:<digest>"
   login_issuer      = "https://login.microsoftonline.com/<tenant ID>/v2.0"
   login_audience    = "<ID of the application northgate-api>"
   monthly_budget    = 100
   budget_email      = "you@example.com"
   allowed_addresses = ["192.0.2.7/32"] # your public address, followed by /32
   ```

   Where the values come from:

   | Value | Where it comes from |
   |---|---|
   | `subscription_id` | `az account show --query id --output tsv` |
   | `image` | Step 3 |
   | `login_issuer`, `login_audience` | The tenant ID and the ID of `northgate-api`, see step 9 in "What a person needs". No `/` at the end of `login_issuer`. No `api://` in `login_audience` |
   | `monthly_budget`, `budget_email` | You choose them |
   | `allowed_addresses` | Your public IPv4 address. A web search for "what is my IP" shows it |

5. Connect `container-apps/` to the state. On a `403`, the permission does not work yet: wait and repeat.

   ```sh
   cd "$(git rev-parse --show-toplevel)/extras/infra/container-apps"
   account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
   terraform init -reconfigure \
     -backend-config=resource_group_name=northgate-state \
     -backend-config="storage_account_name=$account" \
     -backend-config=container_name=tfstate \
     -backend-config=key=container-apps.tfstate \
     -backend-config=use_azuread_auth=true
   ```

## Create, change, go on after an error

Always the same three steps, in `extras/infra/container-apps`, from the first one.

1. The budget, all that the migrations need, and new passwords. The warnings about `-target` are expected. Read each plan before its apply.

   ```sh
   terraform plan -replace=terraform_data.passwords -target=azurerm_consumption_budget_subscription.monthly -target=azurerm_container_app_job.migrations -out migrations.tfplan
   terraform apply migrations.tfplan
   ```

2. The migrations. The first command prints the name of the execution that it starts. Repeat the second one until that execution says `Succeeded`.

   ```sh
   az containerapp job start --name northgate-migrations --resource-group northgate-container-apps
   az containerapp job execution list --name northgate-migrations --resource-group northgate-container-apps --output table
   ```

   `Failed`: do not go on. Find the reason (below), correct it, and start again from step 1.

   | The reason has | What to do |
   |---|---|
   | `permission denied to alter role: …`, with an attribute or the `ADMIN` option | Somebody else created or changed `northgate_app`, and our steps cannot change it. "Start from zero" does help, because it makes a new server: the one exception to "Not for a `Failed` of step 2" |
   | `permission denied for schema public`, `permission denied to create extension` or `permission denied for database` | The administrator may not create in the database (see "Risks"). "Start from zero" and repeating do not help. "Delete", because the environment costs money, and report only the text from `Message` to the next `\n` |
   | The password or SCRAM | See "Risks". "Delete" and report it |
   | Something else that comes back | The reason is in the image or its migrations, and "Start from zero" does not help. "Delete" |

   **Find the reason in the log.** The log is JSON: one event is one long line, in which `\n` is text and not a new line. So no line starts with `Message`.

   ```sh
   az containerapp job logs show --name northgate-migrations --resource-group northgate-container-apps --container migrations
   ```

   It is in preview and installs the extension `containerapp`.

   - Search in what it prints (Terminal on a Mac: Cmd+F) for `Message    :`, with four spaces before the colon, or only for `permission denied`. The reason goes from there to the next `\n`. A quote inside it is written `\"`.
   - Without `Message    :`, the database did not give the error: read the last lines whole.
   - If the command finds no replica any more: in the Azure portal, the resource group `northgate-container-apps`, the Log Analytics workspace `northgate-<8>`, "Logs", and this query. A new line can need some minutes to arrive. The column `reason` has only the reason.

     ```kusto
     ContainerAppConsoleLogs_CL
     | where Log_s contains "Message    :"
     | project TimeGenerated, reason = extract(@"Message +: (.*?)\\n", 1, Log_s)
     | sort by TimeGenerated desc
     ```

   The form of the line comes from the logs of the tests on a local machine. The command and the query have not been tried in Azure.

3. The backend.

   ```sh
   terraform plan -out northgate.tfplan
   terraform apply northgate.tfplan
   ```

   Afterwards a complete `terraform plan` shows `No changes`.

One person at a time (if two did, one repeats the three steps), without a long pause: from step 2 the backend can fail until step 3 has worked, also for a new image or address. If step 2 was started twice, the last execution counts. Step 3 also works days later. If Terraform could not save its state and left the file `errored.tfstate`: first `terraform state push errored.tfstate` in the same folder, and only then another `apply`.

**The rule:**

1. To create, to change a value or the image, for new passwords, and after anything here that ended with an error or that somebody stopped, except "Delete": **the three steps, from step 1.** For a short problem in Azure (a timeout, `429`, `5xx`, another operation running): wait and repeat the three steps. If the error names something of yours (a value, the login, the region, a permission that needs 10 minutes), correct or wait first.
2. If Terraform says `already exists`, or the same error is still there after waiting and correcting, or the state is lost: **"Start from zero".** Not for a `Failed` of step 2 (see there), and not for an `already exists` of only the budget, which would delete all policies for it.

Four notes:

- `Error acquiring the state lock`: somebody is working, so wait. If nobody is, a run was cut off: `terraform force-unlock <ID>`, with the ID of the error, then repeat what was cut off: the three steps, or `terraform destroy`. If you were deleting, do not create.
- If the budget is the only error of step 1 or 3, go on: see "Cost". Also if it says `already exists`. To have the budget of `terraform.tfvars` again: `az consumption budget delete --budget-name northgate-container-apps`, then the three steps.
- `location`: first "Delete" with the old value, then change it, then create.
- `subscription_id`: first delete **both environments** ("Delete" here and in [`aks/README.md`](aks/README.md)) **and the state too**, still signed in to the old subscription. Then change it, and start from "What a person needs".

## See

In `extras/infra/container-apps`. `curl` works only from an allowed address, and the budget is in Cost Management, under Budgets.

```sh
curl "$(terraform output -raw api_url)/api/v1/health"
az containerapp logs show --name northgate-api --resource-group northgate-container-apps
```

## Delete

The commands here ask the subscription that `az` is on, so it must be the one of `subscription_id` (`az account show`). On another one the answer is `false` although the environment exists and costs money.

`terraform destroy`, in `extras/infra/container-apps`. After an error, repeat it. If the error comes back: "Start from zero". Then, always:

```sh
az group exists --name northgate-container-apps
az group exists --name northgate-container-apps-platform
```

Both must say `false`. If the first one says `true`, the state does not know the environment, which stays and costs money, although Terraform says `No objects need to be destroyed`: "Start from zero". If only the second one stays `true`, ask Azure. Then look for anything else with our tag:

```sh
az resource list --tag project=northgate --output table
```

Only the storage of the state is left, and what [`aks/`](aks/README.md) has, if it exists. Nobody has run these two new commands, for the second group and for the tag, after a `terraform destroy` yet.

**What stays after `terraform destroy`:** the group `northgate-state` with the storage, the registered providers, your two permissions, perhaps Azure's free group `NetworkWatcherRG`, and costs and emails up to two days later.

**Terraform does not know these.** Delete them yourself when nobody needs them:

- In Entra ID: the two applications and the test users. Delete an application only if nothing else uses it.
- On this machine, in `extras/infra/container-apps`: `terraform.tfvars` and the `*.tfplan` files. They can have your email, your address and your tenant. Delete `terraform.tfvars` only after `terraform destroy`, which needs it.
- The page: `extras/infra/page/.env` and the image of the page. See ["Start and stop"](page/README.md#start-and-stop).

**The state too,** only when **both** environments are gone, because it has the states of both: this one and [`aks/`](aks/README.md). Look first, signed in to the subscription of the storage, while nobody creates one:

```sh
az group exists --name northgate-container-apps
az group exists --name northgate-aks
```

Both must say `false`. If one says `true`, delete that environment first. Then `az group delete --name northgate-state`, and delete `extras/infra/bootstrap/terraform.tfstate` if it is there. Creating again then starts with "Prepare".

## Start from zero

Deletes the environment without Terraform, **and the policies with it**, from any folder, signed in as in "What a person needs". "Not found" is fine; after another error, run the same command again. Run one command at a time: `az group delete` asks a question, which can swallow the next pasted lines.

```sh
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
az group delete --name northgate-container-apps
az consumption budget delete --budget-name northgate-container-apps
az storage blob delete --account-name "$account" --container-name tfstate --name container-apps.tfstate --auth-mode login
az group exists --name northgate-container-apps-platform
```

- Without the group `northgate-state` there is no state: skip the `blob delete`, and create again from "Prepare", not from the three steps.
- If the `blob delete` reports a lease, a run was cut off. If nobody is working: `az storage blob lease break --account-name "$account" --container-name tfstate --blob-name container-apps.tfstate --auth-mode login`, then delete again.
- The last command must say `false` before you create again. If it stays `true`, ask Azure.

Azure keeps the old Key Vault (with the old passwords) for 7 days and the logs for 14. New names avoid them.

## Cost

Public prices of Spain Central in USD on 2026-12-26 (`prices.azure.com`), 730 hours, without tax:

| Part | A month |
|---|---:|
| Database: `B1ms` 14.53, 32 GB 4.38 | 18.91 |
| Load balancer 18.25 and two public addresses 7.30, which Azure adds for the network | 25.55 |
| One instance of the backend, after the free part: without work, or always working | 13.61 to 47.63 |
| Private DNS zone | 0.50 |
| **Total** | **59 to 93, so 2 to 3 a day** |

A second instance that works all month adds up to 55, and logs at their daily limit up to 30. Key Vault, the state and the jobs cost cents.

**The budget** is at least 1, in the subscription's currency. It works with a free trial and counts what the credit pays, not free quantities, so it can warn although nobody pays. Azure may refuse it in a subscription's first 48 hours: go on, and repeat the three steps later. Step 3 ends with that error too, after creating the backend. An egress address billed without a resource group is not counted: compare with the subscription's cost after a day.

## Risks

Only Azure can show these. Errors were tried without Azure or read in the provider's source. `bootstrap/` was applied in Azure on 2026-12-26, and `aks/` keeps its state there. Only Container Apps and Log Analytics ran with simulated providers alone.

- A `northgate_app` that already has `SUPERUSER`, `REPLICATION` or `BYPASSRLS` needs a superuser to take it away, and Azure gives none.
- The migrations set the password of `northgate_app` as a SCRAM verifier. The documentation speaks for Azure taking it, and nobody has tried it.
- The administrator of Azure may not be allowed to create the tables or the extension in the database that Azure Resource Manager made.
- By Microsoft's page, every user of a new database may create objects in `public` there, so also `northgate_app`. It still cannot change our tables.
- With the real Entra ID and the backend on AKS, the login, a person without the role and the logout were seen on 2026-12-28. A renewal of the login, and the page with the backend on Container Apps, were only tried with a simulated Entra ID.
- With `Key Vault Secrets Officer` on the subscription, a person can read the secrets of every Key Vault there that uses roles.
- The private state has the key of Log Analytics, which the provider exports. It has no password of the database.
- `sslmode=verify-full` may fail with a private network, depending on the DNS, and then the backend does not start. Do not lower it to `require`: decide again.
- Key Vault has no firewall, because Container Apps may not pass it. Only an identity with a role reads it.
- Azure may refuse a budget filter with a group that does not exist yet.
- `Standard_B1ms` in the region, and the first day's real cost in both groups.
