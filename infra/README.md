# Azure environment of the backend

- Terraform for [ADR-009](../prueba/especificacion/adr/009-container-apps.md): `bootstrap/` keeps the state, `container-apps/` runs the backend. `aks/`, a temporary cluster of [ADR-008](../prueba/especificacion/adr/008-aks-terraform.md), has its own [README](aks/README.md) and uses the same storage for its state. **`container-apps/` has not been applied to Azure yet.** `aks/` was created and deleted once, on 2026-12-26.
- It costs money while it exists, and the migrations of today do not run there: see "Risks".
- `./infra/check.sh` checks the three folders with only Docker (with buildx), without an Azure account. `./verify.sh` runs it.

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
| `image` | none | Image of the backend with its digest, `<repository>@sha256:<digest>`. It must be `linux/amd64` and downloadable without a login |
| `login_issuer`, `login_audience` | none | Issuer and audience of the login. The backend does not get them yet (E13) |
| `monthly_budget` | none | At least 1, in the currency of the subscription |
| `budget_email` | none | Who the budget warns |
| `allowed_addresses` | none | IPv4 ranges, at most `/24` each. One address is a `/32`, such as `192.0.2.7/32` |
| `location` | `spaincentral` | Region, in both folders |

## What a person needs

- Terraform 1.17.3 and the Azure CLI.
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
   cd infra/bootstrap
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

3. Write your values in the new file `infra/container-apps/terraform.tfvars`:

   ```hcl
   subscription_id   = "<subscription ID>"
   image             = "<repository>@sha256:<digest>"
   login_issuer      = "https://login.example.com/issuer"
   login_audience    = "northgate-api"
   monthly_budget    = 100
   budget_email      = "you@example.com"
   allowed_addresses = ["192.0.2.7/32"] # your public address, followed by /32
   ```

4. Connect `container-apps/` to the state. On a `403`, the permission does not work yet: wait and repeat.

   ```sh
   cd "$(git rev-parse --show-toplevel)/infra/container-apps"
   account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
   terraform init -reconfigure \
     -backend-config=resource_group_name=northgate-state \
     -backend-config="storage_account_name=$account" \
     -backend-config=container_name=tfstate \
     -backend-config=key=container-apps.tfstate \
     -backend-config=use_azuread_auth=true
   ```

## Create, change, go on after an error

Always the same three steps, in `infra/container-apps`, from the first one. **With the migrations of today, step 2 ends in `Failed`:** see "Risks".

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

   `Failed`: do not go on. Correct the reason, which is in the logs, and start again from step 1. If `Failed` comes back, the reason is in the image or its migrations, and "Start from zero" does not help. With the migrations of today it always does: stop there until E13, and "Delete", because the environment costs money.

   ```sh
   az containerapp job logs show --name northgate-migrations --resource-group northgate-container-apps --container migrations
   ```

   It is in preview and installs the extension `containerapp`. If it finds no replica any more, look in Log Analytics, table `ContainerAppConsoleLogs_CL`.

3. The backend.

   ```sh
   terraform plan -out northgate.tfplan
   terraform apply northgate.tfplan
   ```

One person at a time (if two did, one repeats the three steps), without a long pause: from step 2 the backend can fail until step 3 has worked, also for a new image or address. If step 2 was started twice, the last execution counts. Step 3 also works days later.

**The rule:**

1. To create, to change a value or the image, for new passwords, and after anything here that ended with an error or that somebody stopped, except "Delete": **the three steps, from step 1.** If the error names something of yours (a value, the login, the region, a permission that needs 10 minutes), correct or wait first.
2. If Terraform says `already exists`, or its same error comes back, or the state is lost: **"Start from zero".** Not for a `Failed` of step 2.

Four notes:

- `Error acquiring the state lock`: somebody is working, so wait. If nobody is, a run was cut off: `terraform force-unlock <ID>`, with the ID of the error, then repeat what was cut off: the three steps, or `terraform destroy`. If you were deleting, do not create.
- If the budget is the only error of step 1 or 3, go on: see "Cost".
- `location`: first "Delete" with the old value, then change it, then create.
- `subscription_id`: first delete **both environments** ("Delete" here and in [`aks/README.md`](aks/README.md)) **and the state too**, still signed in to the old subscription. Then change it, and start from "What a person needs".

## See

In `infra/container-apps`. `curl` works only from an allowed address, and the budget is in Cost Management, under Budgets.

```sh
curl "$(terraform output -raw api_url)/api/v1/health"
az containerapp logs show --name northgate-api --resource-group northgate-container-apps
```

## Delete

`terraform destroy`, in `infra/container-apps`. After an error, repeat it. If the error comes back: "Start from zero". Then, always:

```sh
az group exists --name northgate-container-apps
```

It must say `false`. If it says `true`, the state does not know the environment, which stays and costs money, although Terraform says `No objects need to be destroyed`: "Start from zero".

**What stays after `terraform destroy`:** the group `northgate-state` with the storage, the registered providers, your two permissions, perhaps Azure's free group `NetworkWatcherRG`, and costs and emails up to two days later.

**The state too,** only when **both** environments are gone, because it has the states of both: this one and [`aks/`](aks/README.md). Look first, signed in to the subscription of the storage, while nobody creates one:

```sh
az group exists --name northgate-container-apps
az group exists --name northgate-aks
```

Both must say `false`. If one says `true`, delete that environment first. Then `az group delete --name northgate-state`, and delete `infra/bootstrap/terraform.tfstate` if it is there. Creating again then starts with "Prepare".

## Start from zero

Deletes the environment without Terraform, **and the policies with it**, from any folder, signed in as in "What a person needs". "Not found" is fine; after another error, run the same command again. Run one command at a time: `az group delete` asks a question, which can swallow the next pasted lines.

```sh
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
az group delete --name northgate-container-apps
az consumption budget delete --budget-name northgate-container-apps
az storage blob delete --account-name "$account" --container-name tfstate --name container-apps.tfstate --auth-mode login
az group exists --name northgate-container-apps-platform
```

- Without the group `northgate-state` there is no state: skip the `blob delete`.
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

Only Azure can show these. Errors were tried without Azure or read in the provider's source. Container Apps, Log Analytics and `bootstrap/` only ran with simulated providers.

- **The migrations of today fail there.** `beforeMigrate.sql` changes `SUPERUSER`, `REPLICATION` and `BYPASSRLS` of `northgate_app`, which Azure's administrator may not (`permission denied to alter role`). E13 corrects it.
- With `Key Vault Secrets Officer` on the subscription, a person can read the secrets of every Key Vault there that uses roles.
- The private state has the key of Log Analytics, which the provider exports. It has no password of the database.
- `sslmode=verify-full` may fail with a private network, depending on the DNS, and then the backend does not start. Do not lower it to `require`: decide again.
- Key Vault has no firewall, because Container Apps may not pass it. Only an identity with a role reads it.
- Azure may refuse a budget filter with a group that does not exist yet.
- `Standard_B1ms` in the region, and the first day's real cost in both groups.
