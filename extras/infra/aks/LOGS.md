# The logs of the API in Azure

**TL;DR**

- A switch, `logs`, off by default. On, the lines of the API of production can be searched in Azure for 30 days.
- It costs up to about 45 USD a month, and it sends the ID of each agent to Azure.
- **Not tried in Azure.** Turn it on only when production already works on AKS.

## Cost

Spain Central, in USD, without tax, read on 2026-12-28:

- Stored lines cost 2.99 a GB. The first 5 GB of a month are free, for the whole billing account.
- The daily limit is 0.5 GB, about 15 GB a month: **up to about 45 USD a month** if each day is full, about 30 if nothing else uses the free 5 GB. One day of a demonstration costs 0, if nothing else uses the 5 GB.
- The limit is not exact: Azure stops some time after it, and bills what came in. Then no line is stored until the next day, and nobody is warned.
- The lines of PostgreSQL and of the migrations are thrown away in Azure. When more than half is thrown away, Azure bills the rest of that as processed, 0.13 USD a GB.
- The collector runs on the one machine and has no price of its own. The budget `northgate-aks` counts the logs too.

## What goes to Azure

Only the lines of the container `api` in `northgate-prod` are stored. They have no body, business name, reason, name of an agent or token.

They have the **ID of each agent** (`sub`) who logs in, and it stays in Azure for up to 30 days. With Entra ID it belongs to a real person of the tenant.

Who can read it: whoever has a reading role on the workspace, on the group `northgate-aks` or on the subscription. The lines are for finding problems. The audit trail is in the database.

## Turn on and off

The two steps of "Create" are in [`README.md`](README.md#create-change-go-on-after-an-error).

1. **Before.** `extras/deploy/aks/aks.sh create` ended well, and the plan of `extras/infra/aks` says `No changes`. If not, correct that first.

2. **The services,** registered once. First check that `az account show` shows the subscription of `subscription_id`. They stay registered, also after everything is deleted. If Azure asks for another one, stop: somebody has to approve it first.

   ```sh
   for namespace in Microsoft.Insights Microsoft.OperationalInsights Microsoft.OperationsManagement; do
     az provider register --namespace "$namespace" --wait
   done
   ```

3. **On.** Add the line `logs = true` to `extras/infra/aks/terraform.tfvars`. Then both steps of "Create". **Read the plan** before the second one: it says `3 to add, 1 to change, 0 to destroy`, and the cluster `will be updated in-place`.

   If it says `must be replaced` or wants to destroy something: stop and apply nothing. If only names that end in `.logs[0]` `must be replaced` or `will be destroyed` (the cluster may still say `will be updated in-place`), an error left one of them half made: do step 5 (Off), then this step again. If it is anything else, such as the cluster, take the line out and ask for help. Replacing the cluster deletes the data of production.

   **After an error,** run both steps again. The plan can have fewer to add (after a refused workspace it says `3 to add` again). If the error stays or says `already exists`: **never "Start from zero" for an error of the logs**, even if `README.md` says so. It deletes production. Do step 5 (Off). If On says `already exists` again after Off, Azure has something that Terraform does not know. If the error names the workspace: with the logs off, run the command of step 7, then this step again. If it names the rule (`MSCI-...`) or its link: leave the logs off and ask for help.

4. **See.** The pods `ama-logs` are `Running` (with the file of "See" in `README.md`), and the page still works:

   ```sh
   kubectl --kubeconfig "$(git rev-parse --show-toplevel)/.local/aks.kubeconfig" get pods --namespace kube-system
   ```

   The first lines can need 15 minutes. In the portal: the workspace `northgate-aks`, "Logs". Choose "KQL mode", set the time range up to 30 days (it starts with the last 24 hours), and run one of the queries below.

5. **Off,** also when something is wrong: take the line `logs = true` out, then both steps. The plan says `0 to add, 1 to change, 3 to destroy`, fewer to destroy after an error. After an early error it can also say `0 to change` or `No changes`. If the cluster `must be replaced`: apply nothing and ask for help. The logs are gone for good, production stays. If Azure shows the cluster as `Failed` after it refused a change, this is a way out too. If Off has an error, run both steps again, several times if needed, and never "Start from zero" for it: if it stays, ask for help. Production works as it is.

6. **After AKS is deleted,** with `terraform destroy`, the logs are deleted too. Take the line out before AKS is created again: AKS is created without the logs.

7. **Before "Start from zero"** of `README.md`, if the logs were on. It deletes without Terraform, and then Azure would keep them for 14 more days, with their name:

   ```sh
   az monitor log-analytics workspace delete --resource-group northgate-aks --workspace-name northgate-aks --force
   ```

## Queries

`line` is needed because a line that is no valid JSON arrives as text.

All lines of one request. The ID is in the header `X-Correlation-Id` of its answer:

```kusto
ContainerLogV2
| extend line = parse_json(tostring(LogMessage))
| where tostring(line.correlationId) == "<correlation ID>"
| project TimeGenerated, PodName, line
| order by TimeGenerated asc
```

All requests with `403`:

```kusto
ContainerLogV2
| extend line = parse_json(tostring(LogMessage))
| where tostring(line.event) == "request" and toint(line.status) == 403
| project TimeGenerated, tostring(line.route), tostring(line.agentId), tostring(line.correlationId)
```

The 5 slowest requests, the slowest first:

```kusto
ContainerLogV2
| extend line = parse_json(tostring(LogMessage))
| where tostring(line.event) == "request"
| project TimeGenerated, route = tostring(line.route), status = toint(line.status), ms = tolong(line.durationMs)
| top 5 by ms desc
```

## Limits

- A line over 16 KB is cut, so a long error may be no valid JSON. The first query does not find it.
- Lines from before the switch was on are not sent.
