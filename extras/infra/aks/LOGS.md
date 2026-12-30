# The logs of the API in Azure

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

The switch `logs`, off by default, keeps the log lines of the API of production in Azure for 30 days.

- **Cost:** up to about 45 USD a month, or 30 with the free 5 GB of each month (2.99 a GB, about 0.5 GB a day at most). After the daily limit no line is stored until the next day.
- **Personal data:** the lines have the ID of each agent, and no body, name, reason or token. Whoever has a reading role on `northgate-aks` or the subscription can read them.
- **Seen on 2026-12-29:** a request was found by its correlation ID. Turning it off was not tried.

## Turn on

1. Production already works on AKS, and `terraform plan` says `No changes`.
2. Once:

   ```sh
   for namespace in Microsoft.Insights Microsoft.OperationalInsights Microsoft.OperationsManagement; do
     az provider register --namespace "$namespace" --wait
   done
   ```

3. Add `logs = true` to `extras/infra/aks/terraform.tfvars`, and do the two steps of [Create](README.md#create).

**Read the plan first:** `3 to add, 1 to change, 0 to destroy`. If the cluster `must be replaced`, apply nothing: that deletes the data of production.

The first lines can need 15 minutes. In the portal: the workspace `northgate-aks`, "Logs", "KQL mode".

## Turn off

Take the line out, then the same two steps. The plan says `0 to add, 1 to change, 3 to destroy`. The logs are lost, production stays.

- **An error of the logs:** turn them off. **Never "Start from zero"** for it, which deletes production.
- Take the line out before AKS is created again.
- Before "Start from zero", or Azure keeps the logs for 14 more days:

  ```sh
  az monitor log-analytics workspace delete --resource-group northgate-aks --workspace-name northgate-aks --force
  ```

## Queries

One request, by the header `X-Correlation-Id` of its answer:

```kusto
ContainerLogV2
| extend line = parse_json(tostring(LogMessage))
| where tostring(line.correlationId) == "<correlation ID>"
| project TimeGenerated, PodName, line
| order by TimeGenerated asc
```

In place of the last three lines, all requests with `403`:

```kusto
| where tostring(line.event) == "request" and toint(line.status) == 403
```

Or the 5 slowest requests:

```kusto
| where tostring(line.event) == "request"
| project TimeGenerated, route = tostring(line.route), status = toint(line.status), ms = tolong(line.durationMs)
| top 5 by ms desc
```

A line over 16 KB is cut, so the first query does not find it.
