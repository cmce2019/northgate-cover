# Azure environment of the backend

- Terraform for [ADR-009](../prueba/especificacion/adr/009-container-apps.md): `bootstrap/` keeps the state, `container-apps/` runs the backend. **Nothing here has been applied to Azure yet.**
- `./infra/check.sh` checks both folders with only Docker (with buildx): no Terraform, no Azure account. `./verify.sh` runs it.
- It costs money while it exists, and the migrations of today do not run there: see "Risks".

## Resources

| `bootstrap/` | What it is |
|---|---|
| Resource group `northgate-state` | Stays when the rest is deleted |
| Storage account `stnorthgate<8 characters>` | No anonymous access, no shared key, only Entra ID, keeps the versions of each file |
| Container `tfstate` | The state of `container-apps/` |

| `container-apps/` | What it is |
|---|---|
| Resource group `northgate-container-apps` | Holds everything below, except the budget |
| Budget `northgate-container-apps` | On the subscription, for both resource groups of the environment. Warns at 50%, 80% and 100% of what was really spent in the month. It stops nothing |
| Virtual network with two subnets | One for Container Apps (`/27`), one for the database (`/28`) |
| Private DNS zone and its link | The name of the database inside the network |
| PostgreSQL Flexible Server 18 | `B_Standard_B1ms`, 32 GB, no public access, `pg_trgm` allowed |
| Database `northgate` | The tables, which the migrations create |
| Key Vault and two secrets | The passwords of the owner and of the backend |
| Two managed identities | Backend and migrations, each reading only its secrets |
| Role assignments | The secrets of each identity, and `Key Vault Secrets Officer` for who applies |
| Log Analytics | Logs, 30 days, at most 0.5 GB per day |
| Container Apps environment | Profile `Consumption` |
| Container app `northgate-api` | 1 to 2 instances, HTTPS only, only the allowed addresses |
| Job `northgate-migrations` | A person starts it |

Azure also creates the group `northgate-container-apps-platform` for the environment, with a load balancer and public addresses that it bills. Do not change it.

## Variables of `container-apps/`

| Variable | Default | Value |
|---|---|---|
| `subscription_id` | none | Also the only variable of `bootstrap/` without a default |
| `image` | none | Image of the backend with its digest, `<repository>@sha256:<digest>`. It must be `linux/amd64` and downloadable without a login |
| `login_issuer` | none | Issuer of the login. The backend does not get it yet (E13) |
| `login_audience` | none | Audience of the login. The backend does not get it yet (E13) |
| `monthly_budget` | none | At least 1, the smallest budget that Azure accepts, in the currency of the subscription |
| `budget_email` | none | Who the budget warns |
| `allowed_addresses` | none | IPv4 ranges, at most `/24` each. One address is a `/32`, such as `192.0.2.7/32` |
| `location` | `spaincentral` | Region, in both folders |

## What a person needs

- Terraform 1.17.3 and the Azure CLI.
- The role `Owner` on the subscription, or `Contributor` with `User Access Administrator`: it creates role assignments.
- The login, on the subscription that `subscription_id` names, because the `az` commands below use it:

  ```sh
  az login
  az account set --subscription '<your subscription>'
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

  The table of regions of Azure has no mark for Burstable in Spain Central, but it names only a newer series, so it does not decide. If `Standard_B1ms` is missing, find a region that has it with the same command (West Europe has the mark) and write `location = "<region>"` in the `terraform.tfvars` of step 3 of "Prepare". If it only fails while creating: `terraform destroy`, change `location`, start again. The state can stay in its region.

Git ignores `*.tfvars`, plans, states and `.terraform/`. Keep your values only there.

## Prepare

The commands start at the root of the repository. Keep the same terminal.

1. The storage of the state, once. Its own state is the file `bootstrap/terraform.tfstate`: keep it.

   ```sh
   cd infra/bootstrap
   terraform init
   terraform apply -var 'subscription_id=<your subscription>'
   ```

2. Permission to read and write the state. It takes some minutes to work.

   ```sh
   account=$(terraform output -raw storage_account_name)
   az role assignment create --role 'Storage Blob Data Contributor' \
     --assignee "$(az ad signed-in-user show --query id --output tsv)" \
     --scope "$(az storage account show --resource-group northgate-state --name "$account" --query id --output tsv)"
   ```

3. Write the variables without a default in the new file `infra/container-apps/terraform.tfvars`, with your values:

   ```hcl
   subscription_id   = "<your subscription>"
   image             = "<repository>@sha256:<digest>"
   login_issuer      = "https://login.example.com/issuer"
   login_audience    = "northgate-api"
   monthly_budget    = 100
   budget_email      = "you@example.com"
   allowed_addresses = ["192.0.2.7/32"] # your public address, followed by /32
   ```

4. Connect `container-apps/` to the state. If you opened another terminal, set `account` again first, in `infra/bootstrap`, with the first command of step 2. A `403` here means that the permission does not work yet: wait and run `init` again.

   ```sh
   cd ../container-apps
   terraform init \
     -backend-config=resource_group_name=northgate-state \
     -backend-config="storage_account_name=$account" \
     -backend-config=container_name=tfstate \
     -backend-config=key=container-apps.tfstate \
     -backend-config=use_azuread_auth=true
   ```

## Create

Three steps, in `infra/container-apps`. The backend needs the tables, so it comes after the migrations. **With the migrations of today, step 2 ends in `Failed`:** see "Risks".

1. The budget and all that the migrations need.

   ```sh
   terraform plan -target=azurerm_consumption_budget_subscription.monthly -target=azurerm_container_app_job.migrations -out migrations.tfplan
   terraform apply migrations.tfplan
   ```

   Terraform warns that `-target` is not for routine use. Here it is expected, and step 3 has no target.

2. The migrations. The first command prints the name of the execution that it starts. Repeat the second one until that execution says `Succeeded`.

   ```sh
   az containerapp job start --name northgate-migrations --resource-group northgate-container-apps
   az containerapp job execution list --name northgate-migrations --resource-group northgate-container-apps --output table
   ```

   `Failed`: do not go on. The reason is in the logs:

   ```sh
   az containerapp job logs show --name northgate-migrations --resource-group northgate-container-apps --container migrations
   ```

   This command is in preview and installs the extension `containerapp`. If it finds no replica any more, look in the Log Analytics workspace `northgate`, table `ContainerAppConsoleLogs_CL`. Correct the reason and start the job again. Just after step 1 the permissions on the secrets may not work yet: wait some minutes.

3. The backend.

   ```sh
   terraform plan -out northgate.tfplan
   terraform apply northgate.tfplan
   ```

**After any error, plan again and apply the new plan,** in step 1 with its two `-target`. A saved plan works once: `Saved plan is stale`. This is also so for the `403` of Key Vault. If the backend failed, the next plan replaces it, and it has no data. If only the budget fails, go on: see "Cost".

## Change the image or the passwords

| Change | What to do |
|---|---|
| A new image with a migration | Put it in `image` in `terraform.tfvars`, then steps 1 to 3 of "Create" |
| A new image without a migration | Put it in `image`, then only step 3 |
| New passwords | Raise `password_version` in `container-apps/secrets.tf`, then steps 1 to 3 |

Between steps 1 and 3 of new passwords the backend can fail for some minutes. Step 3 starts it with the new ones: nothing to restart.

## See

In `infra/container-apps`:

```sh
terraform output api_url
curl "$(terraform output -raw api_url)/api/v1/health"
az containerapp job execution list --name northgate-migrations --resource-group northgate-container-apps --output table
az containerapp logs show --name northgate-api --resource-group northgate-container-apps
```

`curl` works only from an allowed address. The logs stay in the Log Analytics workspace `northgate`. The budget is in Cost Management of the subscription, under Budgets.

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

**The budget** is at least 1, in the currency of the subscription. It works with a free trial. It counts what was used also while the credit pays for it, but not free quantities, so it can warn although nobody pays. Azure may refuse it in the first 48 hours of a subscription: two of its pages say different things. The rest is created anyway: plan again later, and until then there is no warning. An egress address that Azure would bill without a resource group is not counted: compare the budget with the cost of the subscription after a day.

## Delete

```sh
cd infra/container-apps
terraform destroy
```

**What stays:** the group `northgate-state` with the storage, the registered providers, perhaps the group `NetworkWatcherRG`, which Azure creates by itself with a network and which costs nothing, and costs and emails that arrive up to two days later.

**If the state was lost,** delete the group and the budget by hand, and check that `northgate-container-apps-platform` is gone too:

```sh
az group delete --name northgate-container-apps
az consumption budget delete --budget-name northgate-container-apps
```

To delete the state too, when nothing else exists: `az group delete --name northgate-state`. `terraform destroy` in `bootstrap/` refuses it (`prevent_destroy`).

## Risks

Only a person can see them, in Azure.

- **The migrations of today do not run there.** `beforeMigrate.sql` changes `SUPERUSER`, `REPLICATION` and `BYPASSRLS` of `northgate_app`, which only a superuser may do, and the administrator of Azure is none (`permission denied to alter role`). E13 corrects it.
- Permissions in Key Vault take some minutes. An `apply` can end with a `403`: plan again and apply, which is safe.
- Who applies has `Key Vault Secrets Officer`, so that person can read both passwords.
- The state has the key of Log Analytics, which the provider exports. It is no password of the database, and the state is private.
- `sslmode=verify-full` may not work with a private network, depending on the DNS. If the name does not match, the backend does not start. Do not lower it to `require`: decide again.
- Key Vault can be reached from the internet, but only with an identity that has the role. It is not confirmed that Container Apps can pass its firewall, so it has none.
- The budget only warns, up to two days late. It is not confirmed that Azure accepts a filter with a group that does not exist yet: if it refuses, a second plan creates it.
- `Standard_B1ms` in the region, and the real cost of the first day in both groups.
- The resources of Container Apps, Log Analytics and `bootstrap/` were only tried with simulated providers: their arguments come from the documentation of the provider.
