# A temporary AKS cluster

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

Terraform creates an empty Kubernetes cluster in Azure ([ADR-008](../../adr/008-aks-terraform.md)). The application comes after, with [`aks.sh`](../../deploy/aks/README.md).

- **It costs 6 to 8 USD a day until you [delete it](#delete),** 190 to 225 a month. The real cost is not known yet.
- The budget only warns, at 50%, 80% and 100% of the real cost of a month, up to two days late. It stops nothing. A free trial has 200 USD for 30 days, and then Azure disables the subscription.
- One machine with 4 CPUs: no high availability, no updates.
- Creating it takes 5 to 10 minutes, deleting it about 6.

## What a person needs

- The tools, the role and the storage of the state: [`../README.md`](../README.md), its first two parts.
- `kubectl` and `kubelogin`: `az aks install-cli`.
- The services, once:

  ```sh
  for namespace in Microsoft.Compute Microsoft.Consumption Microsoft.ContainerService Microsoft.Network Microsoft.Storage; do
    az provider register --namespace "$namespace" --wait
  done
  ```

- A machine without `Restrictions`, 4 free CPUs, and version `1.37`:

  ```sh
  az vm list-skus --location spaincentral --resource-type virtualMachines --size Standard_D4s_v5 --output table
  az vm list-usage --location spaincentral --output table
  az aks get-versions --location spaincentral --output table
  ```

## Values

Write `extras/infra/aks/terraform.tfvars`, which Git ignores:

```hcl
subscription_id   = "<subscription ID>"
monthly_budget    = 100
budget_email      = "you@example.com"
allowed_addresses = ["192.0.2.7/32"] # your public address, followed by /32
```

`monthly_budget` is in the currency of the subscription, at least 1. `allowed_addresses` says who reaches the API of the cluster: IPv4, at most `/24` each. Optional: `location` (`spaincentral`), `machine_type` (`Standard_D4s_v5`, or `Standard_D4as_v5`), `kubernetes_version` (`1.37`), and `logs` (`false`, see [`LOGS.md`](LOGS.md)).

Then connect to the state, once on each computer. On a `403`, wait and repeat:

```sh
cd "$(git rev-parse --show-toplevel)/extras/infra/aks"
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
terraform init -reconfigure \
  -backend-config=resource_group_name=northgate-state \
  -backend-config="storage_account_name=$account" \
  -backend-config=container_name=tfstate \
  -backend-config=key=aks.tfstate \
  -backend-config=use_azuread_auth=true
```

## Create

Also to change something. In `extras/infra/aks`, first the plan. Read it, because `apply` does not ask:

```sh
rm -f aks.tfplan
terraform plan -out aks.tfplan
```

```sh
terraform apply aks.tfplan
```

| Problem | What to do |
|---|---|
| An error or a stop | Correct the reason, then both steps again. To stop, press Ctrl+C once and wait. If the creation of the cluster failed, the plan replaces it: that is right |
| Another region, machine or version | [Delete](#delete), change it, create. **The data ends** |
| `already exists`, or the same error again | [Start from zero](#start-from-zero). Never for the logs or the budget |
| Only the budget fails | The cluster works. Try again after 48 hours. If it says `already exists`: `az consumption budget delete --budget-name northgate-aks` |
| `Error acquiring the state lock` | Somebody else works: wait. If nobody does: `terraform force-unlock <ID>` |
| `errored.tfstate` is there | First `terraform state push errored.tfstate` |

## See

From an allowed address. The role can take 5 minutes. This writes the access file `.local/aks.kubeconfig`:

```sh
file="$(git rev-parse --show-toplevel)/.local/aks.kubeconfig"
az role assignment create --role 'Azure Kubernetes Service RBAC Cluster Admin' \
  --assignee "$(az ad signed-in-user show --query id --output tsv)" \
  --scope "$(az aks show --resource-group northgate-aks --name northgate --query id --output tsv)"
az aks get-credentials --resource-group northgate-aks --name northgate --file "$file" --overwrite-existing
kubelogin convert-kubeconfig --login azurecli --kubeconfig "$file"
kubectl --kubeconfig "$file" get nodes
```

To see: one machine that is `Ready`. No answer: your address changed. Correct `allowed_addresses` and do [Create](#create).

## Delete

**All data on AKS ends.** On a new computer, first do [Values](#values). In `extras/infra/aks`, only `yes` deletes:

```sh
terraform destroy
```

Then always check, on the right subscription (`az account show`):

```sh
az group exists --name northgate-aks
az group exists --name northgate-aks-nodes
```

**Both must say `false`.** With `true` it still costs money: run `terraform destroy` again, then [Start from zero](#start-from-zero). The groups `northgate-state` and `NetworkWatcherRG` stay.

## Start from zero

**Deletes everything of AKS without Terraform.** Check `az account show` first, and run one command at a time. If the logs were on, first the command in [`LOGS.md`](LOGS.md#turn-off).

```sh
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
az group delete --name northgate-aks
az consumption budget delete --budget-name northgate-aks
az storage blob delete --account-name "$account" --container-name tfstate --name aks.tfstate --auth-mode login
az group exists --name northgate-aks-nodes
```

"Not found" is fine. Create again only when the last one says `false`.

## Cost of a day

Public prices of Spain Central on 2026-12-26, in USD, without tax:

- `Standard_D4s_v5`: 5.14 (`Standard_D4as_v5`: 4.85)
- Load balancer and address: 0.72
- Disk of 64 GB: 0.37
- **Total: 6.23,** and perhaps 1.20 for `FreeTierInfrastructureCost`, which Azure does not explain
