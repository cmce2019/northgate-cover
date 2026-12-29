# A temporary AKS cluster

- Terraform for [ADR-008](../../../prueba/especificacion/adr/008-aks-terraform.md): one resource group, a cluster with one machine, and a budget. **Tried twice in Azure.** On 2026-12-26: created in 5 min 23 s, a second plan without changes, deleted in 5 min 59 s. On 2026-12-28, to try an access token ([E34](../../../prueba/especificacion/stories/E34.md)): created in 6 minutes, deleted in 5. The same day once more, for the application: created in 4 min 54 s.
- **A day costs 6 to 8 USD while it exists.** Delete it when you have seen it: see "Delete".
- It has **no application**: only an empty Kubernetes cluster.
- **Used Terraform here before the folder moved to `extras/`?** Before any Terraform command, move your local files by hand from the old folder `infra` in the root to the same places in `extras/infra` (`*.tfvars`, `bootstrap/terraform.tfstate`, `errored.tfstate`, `page/.env`), and run `terraform init` again. Git hides the old folder, and without them Terraform in the new one does not know what you have in Azure.

| Resource | What it is |
|---|---|
| Group `northgate-aks` | Holds the cluster |
| Cluster `northgate` | Free control plane, one machine with 4 CPUs, login with Entra ID only, only the allowed addresses |
| Group `northgate-aks-nodes` | Azure creates it for the machine, the disk, the load balancer and an address, and deletes it with the cluster |
| Budget `northgate-aks` | On the subscription, for both groups. Warns at 50%, 80% and 100% of the month's real spend |

## What a person needs

- From [`../README.md`](../README.md), "What a person needs": the tools, the role on the subscription, and the login on your subscription. Not its list of providers.
- The storage of the state, which `../container-apps` uses too. `az group exists --name northgate-state` says if it is there. If not: step 1 of "Prepare" in `../README.md`.
- The permission `Storage Blob Data Contributor` on that storage: in step 2 of that "Prepare", only the lines `account=` and `me=` and the first `az role assignment create`, with its `--scope` line. It can take 10 minutes to work. "Already exists" is fine.
- Nothing else from there: `container-apps` does not have to exist.
- `kubectl` and `kubelogin`, only for "See": `az aks install-cli`.
- The services, registered once:

```sh
for namespace in Microsoft.Compute Microsoft.Consumption Microsoft.ContainerService Microsoft.Network Microsoft.Storage; do
  az provider register --namespace "$namespace" --wait
done
```

## Before creating

These commands only read. Use the region of `location`, which is `spaincentral` if you do not set it.

```sh
az vm list-skus --location spaincentral --resource-type virtualMachines --size Standard_D4s_v5 --output table
az vm list-usage --location spaincentral --output table
az aks get-versions --location spaincentral --output table
```

- The first one shows the machine, and `None` under `Restrictions`. No row, or a restriction: run it with `Standard_D4as_v5`, and set that one as `machine_type`, or choose another region.
- The second one shows at least 4 free CPUs (the limit minus the current value) in `Total Regional vCPUs` and in the family of the machine.
- The third one has `1.37`. If not, set a version that it shows as `kubernetes_version`.

## Values and state

Write your values in a new file `extras/infra/aks/terraform.tfvars`, which Git ignores. So a new terminal has them too, also for `terraform destroy`.

```hcl
subscription_id   = "<subscription ID>"
monthly_budget    = 100
budget_email      = "you@example.com"
allowed_addresses = ["192.0.2.7/32"] # your public address, followed by /32
```

| Variable | Default | Value |
|---|---|---|
| `subscription_id` | none | Where everything is created |
| `monthly_budget` | none | At least 1, in the currency of the subscription |
| `budget_email` | none | Who the budget warns |
| `allowed_addresses` | none | Who reaches the API of the cluster: IPv4 ranges, at most `/24` each, from their first address |
| `location` | `spaincentral` | Region |
| `machine_type` | `Standard_D4s_v5` | Or `Standard_D4as_v5` |
| `kubernetes_version` | `1.37` | Version of Kubernetes |
| `logs` | `false` | Sends the logs of the API to Azure. See [`LOGS.md`](LOGS.md). Not when AKS is created |

Then connect this folder to the state, once on each computer, from any folder of the repository. On a `403`, the permission does not work yet: wait and repeat.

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

A second person, or another computer, does "What a person needs" (without creating the storage), writes `terraform.tfvars` again and runs this block. Use the same values as before: what is different, the next `apply` changes. To add an address, keep the others in `allowed_addresses`.

## Create, change, go on after an error

Two steps, from any folder of the repository. First the plan. It removes the old plan file before, so the `apply` never runs a plan of earlier, also when this one fails:

```sh
cd "$(git rev-parse --show-toplevel)/extras/infra/aks"
rm -f aks.tfplan
terraform plan -out aks.tfplan
```

Read the plan, because the second step does not ask. Then, in the same terminal:

```sh
terraform apply aks.tfplan
```

It takes 5 to 10 minutes. A second time, the plan says `No changes`. `Failed to load "aks.tfplan"` says that the first step made no plan: correct its error.

One person at a time: if two work at once, one gets an error about the lock or `Saved plan is stale`, and does both steps again.

If Terraform could not save its state and left the file `errored.tfstate`: first `terraform state push errored.tfstate` in `extras/infra/aks`, and only then another `apply`.

Create AKS without `logs`, and turn it on later, when the application works: [`LOGS.md`](LOGS.md).

**The rule:**

1. To create, to change the budget, the email or the addresses, and after anything that ended with an error or that somebody stopped, except "Delete": **both steps.** If the error names something of yours (a value, the login, a permission), correct it first. If Azure has a problem, or says that another operation is running, wait and repeat. To stop a run, press Ctrl+C once and wait. After a run that stopped or failed while the cluster was created, the next plan replaces the cluster: that is right.
2. To change the region, the machine or the version, also because Azure refused it: first "Delete", then change it, then create.
3. If Terraform says `already exists`, or the same error comes back after that, or the state is lost: **"Start from zero"**, then both steps. Not for the budget, and not for the logs.

**An error of turning the logs on or off,** also one that names the cluster: never "Start from zero", which deletes the data of production. Turn them off, as in step 5 of [`LOGS.md`](LOGS.md).

**If the budget is the only error,** none of the three: the cluster is there and works, without that warning. Azure can refuse a budget in the first 48 hours of a subscription: do both steps on a later day. If it says `already exists`, or it is refused again: `az consumption budget delete --budget-name northgate-aks`, then both steps.

**`Error acquiring the state lock`:** somebody else is working, so wait. If nobody is, a run was cut off, for example by closing the terminal: run `terraform force-unlock <ID>` in `extras/infra/aks`, with the ID of the error, then what was cut off again, both steps or `terraform destroy`. If you were deleting, do not create.

**Stopped in the portal:** if somebody stopped the cluster there, start it there before you change anything. "Delete" works as it is.

**Another subscription:** first "Delete", then as in [`../README.md`](../README.md): both environments and the state.

## See

From an allowed address, and from any folder of the repository. The role can take 5 minutes. "Already exists" is fine. A second person does the same, and so does anybody after the cluster was created again.

```sh
file="$(git rev-parse --show-toplevel)/.local/aks.kubeconfig"
az role assignment create --role 'Azure Kubernetes Service RBAC Cluster Admin' \
  --assignee "$(az ad signed-in-user show --query id --output tsv)" \
  --scope "$(az aks show --resource-group northgate-aks --name northgate --query id --output tsv)"
az aks get-credentials --resource-group northgate-aks --name northgate --file "$file" --overwrite-existing
kubelogin convert-kubeconfig --login azurecli --kubeconfig "$file"
kubectl --kubeconfig "$file" get nodes
```

The last one shows one machine that is `Ready`. The file `.local/aks.kubeconfig` is only for this cluster, and `~/.kube/config` does not change. If your address changed, `kubectl` does not answer: change `allowed_addresses` and do the two steps of "Create". Terraform works from every address.

The budget is in Cost Management, under Budgets.

## Delete

On a computer that never ran it: write `terraform.tfvars` and run the block of "Values and state". Only `subscription_id` counts to delete, the other three can be any valid values.

```sh
cd "$(git rev-parse --show-toplevel)/extras/infra/aks"
```

Then this command alone, because it asks a question: only `yes` deletes.

```sh
terraform destroy
```

It deletes the logs too, if they were on. Take `logs` out of `terraform.tfvars` before AKS is created again.

After an error, correct what is yours (the login, a permission) and run it again. If the error comes back: "Start from zero".

Then, always, also when it said that all went well. These commands ask the subscription that `az` is on, so it must be the one of `subscription_id` (`az account show`):

```sh
az group exists --name northgate-aks
az group exists --name northgate-aks-nodes
```

Both must say `false`. If one says `true`, the environment is there and costs money, although Terraform says `No objects need to be destroyed`: "Start from zero". Do not create again before both say `false`.

**What stays:** two groups, and both are expected: `northgate-state`, which `container-apps` uses too, and `NetworkWatcherRG`, which Azure creates by itself and which costs nothing. Also the registered services, perhaps your role on the cluster that is gone, which gives no access, and costs and emails that arrive up to two days later. To delete the state too: "Delete" of [`../README.md`](../README.md), only when both environments are gone.

## Start from zero

Deletes this environment without Terraform, from any folder, signed in on the subscription of `subscription_id` (`az account show`): on another one, everything is "not found" and the cluster stays. Nothing in it has to be kept. Run one command at a time: `az group delete` asks a question, which can swallow the next pasted lines. "Not found" is fine; after another error, run the same command again.

If the logs were on, first the last step of [`LOGS.md`](LOGS.md): without it Azure keeps them for 14 more days.

```sh
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
az group delete --name northgate-aks
az consumption budget delete --budget-name northgate-aks
az storage blob delete --account-name "$account" --container-name tfstate --name aks.tfstate --auth-mode login
az group exists --name northgate-aks-nodes
```

- The last command must say `false` before you create again. If it stays `true`, ask Azure.
- Without the group `northgate-state` there is no state: skip the `blob delete`. Creating then starts with "What a person needs".
- If the `blob delete` reports a lease, a run was cut off. If nobody is working: `az storage blob lease break --account-name "$account" --container-name tfstate --blob-name aks.tfstate --auth-mode login`, then delete again. In a new terminal, run the `account=` line first.

## Cost

Public prices of Spain Central in USD on 2026-12-26 (`prices.azure.com`), without tax:

| Part | A day |
|---|---:|
| `Standard_D4s_v5` (`Standard_D4as_v5`: 4.85) | 5.14 |
| Load balancer and outgoing address | 0.72 |
| Disk of 64 GB | 0.37 |
| **Total** | **6.23** |
| A price called `FreeTierInfrastructureCost`, since 2026-10-01, that no page explains and the page of prices contradicts | perhaps 1.20 |

The logs, which are off unless you turn them on, cost extra: see [`LOGS.md`](LOGS.md#cost).

So a day costs 6 to 8 USD, and a month 190 to 225. A free trial has 200 USD for 30 days. Then, or when they are spent, Azure disables the subscription, and a person decides in the portal what happens next. **The budget only warns,** up to two days late, and stops nothing.

## Limits

- One machine: nothing is highly available and nothing is updated. To update, delete and create.
- On 2026-12-26 Azure accepted the budget and had the machine `Standard_D4s_v5`. Another subscription or another day can answer differently: look first ("Before creating"). The real cost is not known yet.
- AKS turned on LocalDNS by itself, with Kubernetes 1.37.2. With network policies that deny by default, pods then find no names until a rule opens port 53 of the machine: see "Names" in the story [E11](../../../prueba/especificacion/stories/E11.md).
