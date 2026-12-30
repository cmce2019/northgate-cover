# Terraform for Azure

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

**Not needed to run the application.** [`aks/`](aks/README.md): a temporary cluster. `bootstrap/`: its state. [`page/`](page/README.md): the page with Entra ID. `./extras/infra/check.sh` checks the Terraform with only Docker.

## What a person needs

- Terraform 1.17.3, Azure CLI, Docker.
- The role `Owner`, or `Contributor` with `User Access Administrator`, on the subscription.
- `az login`, then `az account set --subscription '<subscription ID>'`.
- In the Microsoft Entra admin center:
  1. Register `northgate-api` and `northgate-web`, "Single tenant only".
  2. `northgate-api`: Application ID URI `api://<its ID>`, scope `access` ("Admins and users"), app role `agent` for `Users/Groups`. In the manifest, `requestedAccessTokenVersion` is `2`, or the API answers `401`.
  3. `northgate-web`: redirect `http://localhost:8080/` of type **SPA**, permission `access` of `northgate-api`.
  4. "Enterprise apps", `northgate-api`: assign each user the role `agent`.

## Prepare

The state can have secrets: never commit it. Create its storage once:

```sh
cd extras/infra/bootstrap
terraform init
terraform apply -var 'subscription_id=<subscription ID>'
```

Then your permission, which can need 10 minutes:

```sh
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
az role assignment create --role 'Storage Blob Data Contributor' \
  --assignee "$(az ad signed-in-user show --query id --output tsv)" \
  --scope "$(az storage account show --resource-group northgate-state --name "$account" --query id --output tsv)"
```

## Delete

1. [The cluster](aks/README.md#delete). `az resource list --tag project=northgate --output table` shows what is left.
2. `az group delete --name northgate-state`, and the file `extras/infra/bootstrap/terraform.tfstate`.
3. By hand: the two applications and the test users in Entra ID, `terraform.tfvars`, `*.tfplan` and `extras/infra/page/.env`.
