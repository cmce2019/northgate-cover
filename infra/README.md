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
| Resource group `northgate-container-apps` | Holds everything below |
| Budget | Warns at 50%, 80% and 100% of what was really spent in the month. It stops nothing |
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

Azure also creates the group `northgate-container-apps-platform` for the environment. Do not change it.

## Variables of `container-apps/`

| Variable | Default | Value |
|---|---|---|
| `subscription_id` | none | Also the only variable of `bootstrap/` without a default |
| `image` | none | Image of the backend with its digest, `<repository>@sha256:<digest>`. It must be downloadable without a login |
| `login_issuer` | none | Issuer of the login. The backend does not get it yet (E13) |
| `login_audience` | none | Audience of the login. The backend does not get it yet (E13) |
| `monthly_budget` | none | Greater than 0, in the currency of the subscription |
| `budget_email` | none | Who the budget warns |
| `allowed_addresses` | none | IPv4 ranges, at most `/24` each. One address is a `/32`, such as `192.0.2.7/32` |
| `location` | `spaincentral` | Region, in both folders |

## What a person needs

- Terraform 1.17.3 and the Azure CLI, logged in with `az login`.
- The role `Owner` on the subscription, or `Contributor` with `User Access Administrator`: it creates role assignments.
- These resource providers, registered once with `az provider register --namespace <name>`: `Microsoft.App`, `Microsoft.Authorization`, `Microsoft.Consumption`, `Microsoft.DBforPostgreSQL`, `Microsoft.KeyVault`, `Microsoft.ManagedIdentity`, `Microsoft.Network`, `Microsoft.OperationalInsights`, `Microsoft.Storage`. If Azure asks for another one, register it too.

Git ignores `*.tfvars`, plans, states and `.terraform/`. Keep the values only there.

## Create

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

3. Write the variables without a default in `container-apps/terraform.tfvars`.

4. The rest, with the same `account`.

   ```sh
   cd ../container-apps
   terraform init \
     -backend-config=resource_group_name=northgate-state \
     -backend-config="storage_account_name=$account" \
     -backend-config=container_name=tfstate \
     -backend-config=key=container-apps.tfstate \
     -backend-config=use_azuread_auth=true
   terraform plan -out northgate.tfplan
   terraform apply northgate.tfplan
   ```

5. The migrations. Until they run, the backend has no tables and restarts.

   ```sh
   az containerapp job start --name northgate-migrations --resource-group northgate-container-apps
   ```

## See

```sh
terraform output api_url
curl "$(terraform output -raw api_url)/api/v1/health"
az containerapp job execution list --name northgate-migrations --resource-group northgate-container-apps --output table
az containerapp logs show --name northgate-api --resource-group northgate-container-apps
```

The logs stay in the Log Analytics workspace `northgate`. The budget is in Cost Management of its resource group.

## Change the passwords

Raise `password_version` in `container-apps/secrets.tf`, apply, start the migrations (they give the backend user its new one) and restart the backend with `az containerapp revision restart`.

## Delete

```sh
cd infra/container-apps
terraform destroy
```

The state stays. To delete it too, when nothing else exists: `az group delete --name northgate-state`. Terraform refuses it (`prevent_destroy`).

## Risks

Only a person can see them, in Azure.

- **The migrations of today do not run there.** `beforeMigrate.sql` changes `SUPERUSER`, `REPLICATION` and `BYPASSRLS` of `northgate_app`, which only a superuser may do, and the administrator of Azure is none (`permission denied to alter role`). E13 corrects it.
- Permissions in Key Vault take some minutes. The first `apply` can end with a `403`: run it again, which is safe.
- Who applies has `Key Vault Secrets Officer`, so that person can read both passwords.
- `sslmode=verify-full` may not work with a private network, depending on the DNS. If the name does not match, the backend does not start. Do not lower it to `require`: decide again.
- Key Vault can be reached from the internet, but only with an identity that has the role.
- The budget only warns, up to two days late.
