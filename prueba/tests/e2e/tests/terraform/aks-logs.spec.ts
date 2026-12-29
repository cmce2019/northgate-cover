import {expect, test} from '@playwright/test';
import {fixture} from './infra';
import {type Change, type Outcome, planned, type Values} from './plans';

/*
 * What the switch `logs` of extras/infra/aks changes in the plan (S62): nothing when it is off. Azure is simulated: no account, and no plan or
 * apply with a real provider. The simulated provider never says "must be replaced", so these tests look at which settings change instead.
 */
test.describe.configure({timeout: 15 * 60_000});

const GROUP = 'azurerm_resource_group.aks';
const CLUSTER = 'azurerm_kubernetes_cluster.aks';
const BUDGET = 'azurerm_consumption_budget_subscription.monthly';
const WORKSPACE = 'azurerm_log_analytics_workspace.logs[0]';
const RULE = 'azurerm_monitor_data_collection_rule.logs[0]';
const LINK = 'azurerm_monitor_data_collection_rule_association.logs[0]';
const TAGS = {project: 'northgate'};
const NOTHING = ['no-op'];

/**
 * Every setting that the creation of aks had before S62, with the values of variables-aks.tftest.hcl. Taken from the plan of 4fd2048.
 * A story that changes the cluster on purpose changes it here too.
 */
const CREATION: Record<string, Values> = {
  [GROUP]: {name: 'northgate-aks', location: 'spaincentral', tags: TAGS},
  [CLUSTER]: {
    name: 'northgate',
    resource_group_name: 'northgate-aks',
    location: 'spaincentral',
    node_resource_group: 'northgate-aks-nodes',
    dns_prefix: 'northgate',
    kubernetes_version: '1.37',
    sku_tier: 'Free',
    tags: TAGS,
    identity: [{type: 'SystemAssigned'}],
    local_account_disabled: true,
    azure_active_directory_role_based_access_control: [{azure_rbac_enabled: true, tenant_id: '00000000-0000-0000-0000-00000000000c'}],
    api_server_access_profile: [{authorized_ip_ranges: ['192.0.2.0/24', '192.0.2.7/32']}],
    run_command_enabled: false,
    network_profile: [{
      network_plugin: 'azure', network_plugin_mode: 'overlay', network_data_plane: 'cilium', network_policy: 'cilium', load_balancer_sku: 'standard',
    }],
    default_node_pool: [{
      name: 'system', vm_size: 'Standard_D4s_v5', node_count: 1, auto_scaling_enabled: false, os_disk_size_gb: 64, max_pods: 60,
      upgrade_settings: [{max_surge: '10%'}],
    }],
    node_provisioning_profile: [{mode: 'Manual', default_node_pools: 'None'}],
    node_os_upgrade_channel: 'None',
  },
  [BUDGET]: {
    name: 'northgate-aks',
    subscription_id: '/subscriptions/00000000-0000-0000-0000-000000000000',
    amount: 25,
    time_grain: 'Monthly',
    filter: [{dimension: [{name: 'ResourceGroupName', values: ['northgate-aks', 'northgate-aks-nodes']}]}],
    // The first day of the month of the plan.
    time_period: [{start_date: expect.stringMatching(/^\d{4}-\d{2}-01T00:00:00Z$/)}],
    notification: expect.arrayContaining([50, 80, 100].map((threshold) =>
      ({threshold, operator: 'GreaterThanOrEqualTo', threshold_type: 'Actual', contact_emails: ['budget@example.com']}))),
  },
};

// One build for all tests of this file. After a test that fails Playwright starts again, and Docker kept the build.
let all: Promise<Record<string, Outcome>> | undefined;

async function steps(): Promise<Outcome> {
  all ??= planned({steps: fixture('logs-aks.tftest.hcl')});
  return (await all).steps;
}

test('S62_AC1 without logs aks is created with every setting of before and nothing else, and only logs = true adds something', async () => {
  const {plans, errors} = await steps();
  expect(errors).toEqual([]);
  expect(actions(plans.creation)).toEqual({[GROUP]: ['create'], [CLUSTER]: ['create'], [BUDGET]: ['create']});
  expect(Object.fromEntries(plans.creation.map(({address, after}) => [address, after]))).toEqual(CREATION);
  expect(change(plans.creation, BUDGET).after.notification).toHaveLength(3);
  // The opposite: with the switch the same plan has more.
  expect(Object.keys(actions(plans.plan_on))).toHaveLength(6);
});

test('S62_AC2 logs = true adds exactly a workspace, a rule and its link, and changes only the collector of the cluster', async () => {
  const {plans, states, errors} = await steps();
  expect(errors).toEqual([]);
  expect(actions(plans.plan_on)).toEqual({
    [GROUP]: NOTHING, [BUDGET]: NOTHING, [CLUSTER]: ['update'], [WORKSPACE]: ['create'], [RULE]: ['create'], [LINK]: ['create'],
  });
  expect(change(plans.plan_on, WORKSPACE).after).toEqual({
    name: 'northgate-aks', resource_group_name: 'northgate-aks', location: 'spaincentral', sku: 'PerGB2018', retention_in_days: 30, daily_quota_gb: 0.5, tags: TAGS,
  });
  expect(change(plans.plan_on, RULE).after).toMatchObject({
    name: 'MSCI-spaincentral-northgate', resource_group_name: 'northgate-aks', location: 'spaincentral', kind: 'Linux', tags: TAGS,
  });
  expect(changedSettings(change(plans.plan_on, CLUSTER))).toEqual(['oms_agent']);

  // Who names whom, which is known after the apply.
  const {[CLUSTER]: cluster, [WORKSPACE]: workspace, [RULE]: rule, [LINK]: link} = states.on;
  expect(cluster.oms_agent).toEqual([expect.objectContaining({log_analytics_workspace_id: workspace.id, msi_auth_for_monitoring_enabled: true})]);
  expect(rule.destinations).toEqual([{log_analytics: [expect.objectContaining({workspace_resource_id: workspace.id})]}]);
  expect(link).toMatchObject({name: 'ContainerInsightsExtension', target_resource_id: cluster.id, data_collection_rule_id: rule.id});
  expect(new Set([workspace.id, cluster.id, rule.id]).size, 'three different IDs').toBe(3);
  expect([...new Set(Object.values(actions(plans.plan_on_again)).flat())], 'the same commands again').toEqual(NOTHING);

  const elsewhere = plans.plan_on_in_another_region;
  expect(change(elsewhere, RULE).after).toMatchObject({name: 'MSCI-westeurope-northgate', location: 'westeurope'});
  expect(change(elsewhere, WORKSPACE).after.location).toBe('westeurope');
});

test('S62_AC3 the rule takes only the lines of the container api of production, and sends them only to the workspace', async () => {
  const {plans} = await steps();
  const {data_sources: sources, data_flow: flows, destinations, ...others} = change(plans.plan_on, RULE).after as {
    data_sources: {extension: {extension_json: string}[]}[]; data_flow: Values[]; destinations: {log_analytics: Values[]}[];
  };
  // Nothing else, such as an identity or a stream of its own. A description says nothing to Azure.
  expect(Object.keys(others).filter((name) => name !== 'description').sort()).toEqual(['kind', 'location', 'name', 'resource_group_name', 'tags']);

  expect(sources, 'no Syslog and no metrics beside the extension').toEqual([{extension: [{
    name: 'ContainerInsightsExtension', extension_name: 'ContainerInsights', streams: ['Microsoft-ContainerLogV2'], extension_json: expect.any(String),
  }]}]);
  expect(JSON.parse(sources[0].extension[0].extension_json)).toEqual({
    dataCollectionSettings: {interval: '1m', namespaceFilteringMode: 'Off', enableContainerLogV2: true},
  });

  expect(destinations.map((one) => Object.keys(one)), 'kinds of destinations').toEqual([['log_analytics']]);
  expect(destinations[0].log_analytics).toHaveLength(1);
  const {transform_kql: filter, ...flow} = flows[0];
  expect(flows).toHaveLength(1);
  expect(flow).toEqual({streams: ['Microsoft-ContainerLogV2'], destinations: [destinations[0].log_analytics[0].name]});
  expect(String(filter).replace(/\s+/g, ' ').trim()).toBe("source | where PodNamespace == 'northgate-prod' and ContainerName == 'api'");
});

test('S62_AC4 logs off again deletes exactly the three of the logs, and the cluster loses only the collector', async () => {
  const {plans, states, errors} = await steps();
  expect(errors).toEqual([]);
  expect(actions(plans.plan_off)).toEqual({
    [GROUP]: NOTHING, [BUDGET]: NOTHING, [CLUSTER]: ['update'], [WORKSPACE]: ['delete'], [RULE]: ['delete'], [LINK]: ['delete'],
  });
  expect(changedSettings(change(plans.plan_off, CLUSTER))).toEqual(['oms_agent']);
  expect(states.on[CLUSTER].oms_agent, 'with the logs').toHaveLength(1);
  expect(states.off, 'the environment is the one of before').toEqual(states.created);
  expect(actions(plans.plan_off_again)).toEqual({[GROUP]: NOTHING, [CLUSTER]: NOTHING, [BUDGET]: NOTHING});
});

test('S62_AC1 logs takes true and false, also as the texts true and 1, and every other value is refused before anything is planned', async () => {
  const value = (text: string) => `run "value" {\n  command = plan\n  variables {\n    logs = ${text}\n  }\n}\n`;
  const outcomes = await planned({
    on: value('true'), text: value('"true"'), one: value('"1"'), off: value('false'),
    yes: value('"yes"'), empty: value('""'), number: value('2'), list: value('["true"]'),
  });
  for (const [name, count] of [['on', 6], ['text', 6], ['one', 6], ['off', 3]] as const) {
    expect(outcomes[name].errors, `the errors of ${name}`).toEqual([]);
    expect(Object.keys(actions(outcomes[name].plans.value)), `the resources of ${name}`).toHaveLength(count);
  }
  for (const name of ['yes', 'empty', 'number', 'list']) {
    expect(outcomes[name].errors, `the errors of ${name}`).toEqual([expect.stringMatching(/\bvar(iable)?\W+logs\b[\s\S]*\bbool\b/)]);
    expect(outcomes[name].plans, `the plans of ${name}`).toEqual({});
  }
});

function actions(plan: Change[] = []): Record<string, string[]> {
  return Object.fromEntries(plan.map((one) => [one.address, one.actions]));
}

function change(plan: Change[], address: string): Change {
  const found = plan.filter((one) => one.address === address);
  expect(found, `${address} in the plan`).toHaveLength(1);
  return found[0];
}

function changedSettings({before, after}: Change): string[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return names.filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name])).sort();
}
