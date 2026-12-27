import {expect, test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {docker, dockerLines, execute, type Checkout, type Result} from './checkout';
import {authorization} from './login/login';
import {byName} from './order';
import {day} from './quotes/quotes';

/** A copy of the application that these tests may break. */
type Copy = {url: string; checkout: () => Checkout; run: () => Promise<Result>; project: () => Promise<string>};

type Container = {
  Id: string;
  Name: string;
  RestartCount: number;
  Config: {User: string; Env: string[]; Labels: Record<string, string>};
  HostConfig: {ReadonlyRootfs: boolean; LogConfig: {Type: string; Config: Record<string, string>}};
  NetworkSettings: {Networks: Record<string, {IPAddress: string}>};
  State: {Status: string; ExitCode: number; StartedAt: string; FinishedAt: string};
};

const NEVER_STARTED = '0001-01-01T00:00:00Z';
const MIGRATIONS = 'prueba/src/backend/migrations/src/main/resources/db/migration';
const TABLES = ['quote', 'quote_review_reason', 'policy', 'policy_version', 'premium_movement', 'idempotency_record'];

/** The tests of S16, and one of S21, that need containers. run.spec.ts calls this last. */
export function backendUserTests(copy: Copy): void {
  /** Also the containers that ended. */
  async function containers(service?: string): Promise<Container[]> {
    const ids = await dockerLines('ps', '--all', '--quiet', '--no-trunc',
      '--filter', `label=com.docker.compose.project=${await copy.project()}`);
    const all = JSON.parse(await docker('inspect', ...ids)) as Container[];
    return all.filter((c) => service === undefined || serviceOf(c) === service);
  }

  async function migrations(): Promise<Container> {
    const found = await containers('migrations');
    expect(found, 'containers of the service migrations').toHaveLength(1);
    return found[0];
  }

  /** As the owner, who can write also when the database is read-only for the others. */
  async function sql(statement: string): Promise<string> {
    const [db] = await containers('db');
    return docker('exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=off', db.Id,
      'psql', '-U', 'northgate', '-d', 'northgate', '-v', 'ON_ERROR_STOP=1', '-qtAX', '-c', statement);
  }

  async function passwordFile(): Promise<string> {
    return join(copy.checkout().path, '.local', `${await copy.project()}.env`);
  }

  async function passwords(): Promise<{owner: string; backend: string}> {
    const text = readFileSync(await passwordFile(), 'utf8');
    const valueOf = (name: string): string => {
      const values = [...text.matchAll(new RegExp(`^${name}=(.*)$`, 'gm'))].map(([, value]) => value);
      // Only the number: the message of a failure must not have a password.
      expect(values.length, `lines ${name} of the password file`).toBe(1);
      expect(values[0].length, `length of ${name}`).toBeGreaterThanOrEqual(32);
      return values[0];
    };
    const found = {owner: valueOf('DB_PASSWORD'), backend: valueOf('DB_APP_PASSWORD')};
    expect(found.owner === found.backend, 'the two passwords are the same').toBe(false);
    return found;
  }

  async function start(): Promise<void> {
    const {code, output} = await copy.run();
    expect(code, await masked(output)).toBe(0);
  }

  /** The text without the passwords, for the message of a failure. */
  async function masked(text: string): Promise<string> {
    const {owner, backend} = await passwords();
    return [...parts(owner), ...parts(backend)].reduce((rest, part) => rest.replaceAll(part, '***'), text);
  }

  /** Every row of every table, as text. */
  async function stored(): Promise<Record<string, string>> {
    const rows: Record<string, string> = {};
    for (const table of TABLES) {
      rows[table] = await sql(`select to_jsonb(t) from ${table} t order by id`);
    }
    return rows;
  }

  /** As Alba Marsh, unless `headers` has the token of another agent. */
  async function send(method: string, path: string, status: number, body?: object, headers: Record<string, string> = {}) {
    const response = await fetch(`${copy.url}/api/v1${path}`, {
      method, headers: {'Content-Type': 'application/json', ...(await authorization(copy.url)), ...headers}, body: body && JSON.stringify(body),
    });
    const text = await response.text();
    expect(response.status, `${method} ${path}: ${text}`).toBe(status);
    return JSON.parse(text);
  }

  async function expectNoPasswordInLogs(output: string): Promise<void> {
    const {owner, backend} = await passwords();
    const texts: Record<string, string> = {'run.sh': output};
    for (const c of (await containers()).filter(({State}) => State.StartedAt !== NEVER_STARTED)) {
      const log = await execute('docker', ['logs', c.Id]);
      expect(log.code, c.Name).toBe(0);
      expect(log.output.length, `size of the log of ${c.Name}`).toBeGreaterThan(0);
      texts[c.Name] = log.output;
    }
    // Only the names: the message of a failure must not have a password either.
    const having = (password: string) => Object.keys(texts)
      .filter((name) => parts(password).some((part) => texts[name].includes(part)));
    expect(having(owner), 'logs with the password of the owner').toEqual([]);
    expect(having(backend), 'logs with the password of the backend user').toEqual([]);
  }

  /** The step failed for the reason of the test, and no API started after it. */
  async function expectStopped(result: Result, apisBefore: Container[], cause: string): Promise<void> {
    const output = await masked(result.output);
    expect(result.code, output).toBe(1);
    expect(output).toContain('migrations');
    const step = await migrations();
    expect(step.State.Status).toBe('exited');
    expect(step.State.ExitCode).not.toBe(0);
    expect(await masked(await logOf(step))).toContain(cause);
    const old = new Map(apisBefore.map((c) => [c.Id, c.State.StartedAt]));
    for (const api of await containers('api')) {
      expect(api.State.StartedAt, `start of ${api.Name}`).toBe(old.get(api.Id) ?? NEVER_STARTED);
    }
    await expectNoPasswordInLogs(result.output);
  }

  /**
   * Stops the statement that sets the password while run.sh runs, and expects that nothing was logged with it.
   * Another session holds the row of the user, so that the statement waits: the test needs no luck with the time.
   */
  async function expectNoPasswordWhenStopped(stop: 'pg_cancel_backend' | 'pg_terminate_backend', cause: string): Promise<void> {
    await start();
    const apis = await containers('api');
    const [db] = await containers('db');
    const stepBefore = await migrations();
    const logsBefore = {db: await logOf(db), step: await logOf(stepBefore)};
    const holder = `holder-${randomUUID()}`;
    // Now the log of PostgreSQL also has the context of an error: the statement inside the callback. With the quotes,
    // because without them default means reset.
    await sql(`alter role northgate set log_error_verbosity = 'default'`);
    const holding = execute('docker', ['exec', '-e', `PGAPPNAME=${holder}`, db.Id, 'psql', '-U', 'northgate', '-d', 'northgate',
      '-c', 'begin; alter role northgate_app connection limit -1; select pg_sleep(900)']);
    let running: Promise<Result> | undefined;
    try {
      await expect.poll(() => sql(`select wait_event from pg_stat_activity where application_name = '${holder}'`),
        {message: 'the session that holds the row of the user', timeout: 30_000}).toBe('PgSleep');

      let ended = false;
      running = copy.run().finally(() => ended = true);
      let pid = '';
      await expect.poll(async () => {
        pid = await sql(`select a.pid from pg_stat_activity a, pg_stat_activity h
          where h.application_name = '${holder}' and h.pid = any(pg_blocking_pids(a.pid))
          and a.wait_event_type = 'Lock' and a.query like '%northgate.app_password%'`);
        return ended || pid !== '';
      }, {message: 'the callback waits for the row, or run.sh ended', timeout: 10 * 60_000}).toBe(true);
      expect(pid, 'process of the callback that waits for the row').toMatch(/^\d+$/);
      expect(await sql(`select ${stop}(${pid})`)).toBe('t');

      await expectStopped(await running, apis, cause);
      const step = await migrations();
      const stepLog = await logOf(step);
      // Compose starts the same container again, and its log keeps the runs before.
      const newStepLog = step.Id === stepBefore.Id ? stepLog.slice(logsBefore.step.length) : stepLog;
      expect(await masked(newStepLog), 'new lines of the log of the step').toContain(cause);

      // Exactly this statement: in the lines of the stopped process, and with the verifier in place of the password.
      const lines = entries((await logOf(db)).slice(logsBefore.db.length)).filter((entry) => entry.pid === pid);
      const reason = stop === 'pg_cancel_backend' ? 'canceling statement due to user request'
        : 'terminating connection due to administrator command';
      expect(lines.some(({text}) => text.includes(reason)), `the log of db says of process ${pid}: ${reason}`).toBe(true);
      const statement = lines.find(({text}) => text.includes('SQL statement "alter role northgate_app'))?.text ?? '';
      expect(statement !== '', 'the log of db shows a stopped "alter role northgate_app"').toBe(true);
      expect(statement.includes(`password 'SCRAM-SHA-256$`), 'the stopped statement sets the password, with a verifier').toBe(true);
    } finally {
      await sql(`select pg_terminate_backend(pid) from pg_stat_activity where application_name = '${holder}'`);
      await sql('alter role northgate reset log_error_verbosity');
      await holding;
      await running;
      await start();
    }
  }

  test.describe('the user of the backend', () => {
    test('S16_AC3 the service migrations creates the tables and ends before the API starts', async () => {
      const {code, output} = await copy.run();
      expect(code, await masked(output)).toBe(0);

      const step = await migrations();
      expect(step.State.Status).toBe('exited');
      expect(step.State.ExitCode).toBe(0);
      expect(step.RestartCount).toBe(0);
      expect(['', '0', 'root'], 'its user').not.toContain(step.Config.User.split(':')[0]);
      expect(step.HostConfig.ReadonlyRootfs, 'read-only root').toBe(true);
      const apis = await containers('api');
      expect(apis).toHaveLength(2);
      for (const api of apis) {
        expect(Date.parse(api.State.StartedAt), `${api.Name} started after the step`)
          .toBeGreaterThanOrEqual(Date.parse(step.State.FinishedAt));
      }
      expect(await sql(`select distinct tableowner from pg_tables where schemaname = 'public'`)).toBe('northgate');
      expect(await sql('select distinct installed_by from flyway_schema_history')).toBe('northgate');
      await expectNoPasswordInLogs(output);
    });

    test('S16_AC3 no API has the password of the owner in a variable or a file', async () => {
      const {owner, backend} = await passwords();
      const marker = `marker-${randomUUID()}`;
      for (const api of await containers('api')) {
        const variables = await docker('exec', api.Id, 'sh', '-c', String.raw`tr '\0' '\n' < /proc/1/environ`);
        // Booleans and names: a failure must not print a password.
        expect(variables.includes(backend), `${api.Name} has its own password`).toBe(true);
        expect(variables.includes(owner), `a variable of the process of ${api.Name} has it`).toBe(false);
        expect(api.Config.Env.some((value) => value.includes(owner)), `a variable of ${api.Name} has it`).toBe(false);

        // The marker proves that the search reads the files.
        const file = await docker('exec', api.Id, 'mktemp');
        await docker('exec', api.Id, 'sh', '-c', 'echo "$1" > "$2"', 'sh', marker, file);
        const search = await execute('docker', ['exec', api.Id, 'sh', '-c',
          String.raw`find / \( -path /proc -o -path /sys -o -path /dev \) -prune -o -type f -exec grep -lF -e "$1" -e "$2" {} + 2>/dev/null`,
          'sh', owner, marker]);
        await docker('exec', api.Id, 'rm', file);
        expect(search.stdout.trim().split('\n'), `files of ${api.Name}`).toEqual([file]);
      }
    });

    test('S16_AC4 every operation works through Nginx, and both APIs use the backend user', async () => {
      const {id} = await send('POST', '/quotes', 201,
        {businessName: 'Backend User Bar', businessType: 'RESTAURANT', insuredValue: '600000.00', startDate: day(1)},
        await authorization(copy.url, 'agent-b'));
      expect(await send('POST', `/quotes/${id}/review`, 200, {decision: 'APPROVED', comment: 'Seen on site'}))
        .toMatchObject({status: 'READY', review: {decision: 'APPROVED', comment: 'Seen on site'}});

      const key = {'Idempotency-Key': randomUUID()};
      const issued = await send('POST', '/policies', 201, {quoteId: id}, key);
      expect(await send('POST', '/policies', 201, {quoteId: id}, key)).toEqual(issued);
      expect(await sql(`select count(*) from policy where quote_id = '${id}'`)).toBe('1');

      const change = (kind: string, revision: number, body: object) => send('POST', `/policies/${issued.id}/${kind}`, 200, body,
        {'Idempotency-Key': randomUUID(), 'If-Match': `"${revision}"`});
      await change('endorsements', 0, {insuredValue: '700000.00', effectiveDate: day(31), reason: 'New stock'});
      await change('cancellation', 1, {effectiveDate: day(11), reason: 'Bar closed'});

      const policy = await send('GET', `/policies/${issued.id}`, 200);
      expect(policy).toMatchObject({status: 'CANCELLED', cancelledFrom: day(11), number: issued.number});
      expect(policy.versions.map((version: {state: string}) => version.state)[1]).toBe('REVERSED');
      const movements = policy.movements as {type: string; amount: string}[];
      expect(movements).toHaveLength(4);
      expect(movements[0]).toMatchObject({type: 'ISSUE', amount: '2244.00'});
      expect(movements[1].type).toBe('ENDORSEMENT');
      expect(movements[2]).toMatchObject({type: 'ENDORSEMENT', amount: `-${movements[1].amount}`});
      expect(movements[3].type).toBe('CANCELLATION');
      expect(await send('GET', `/quotes/${id}`, 200)).toMatchObject({status: 'ISSUED', policy: {id: issued.id}});
      const list = await send('GET', '/quotes?size=100', 200);
      expect(list.items.find((quote: {id: string}) => quote.id === id)).toMatchObject({status: 'ISSUED'});

      const users = await sql(`select distinct host(client_addr) || ' ' || usename from pg_stat_activity
        where datname = 'northgate' and client_addr is not null order by 1`);
      const addresses = (await containers('api')).flatMap((c) => Object.values(c.NetworkSettings.Networks).map((n) => n.IPAddress));
      expect(addresses).toHaveLength(2);
      expect(users.split('\n').sort(byName)).toEqual(addresses.map((address) => `${address} northgate_app`).sort(byName));
    });

    test('S16_AC5 a copy from before this story starts and keeps its data', async () => {
      const before = await stored();
      for (const table of TABLES) {
        expect(before[table], `rows of ${table}`).not.toBe('');
      }
      const {owner} = await passwords();
      // What the copy did not have before this story: the step, the user, its permissions and its password.
      const project = await copy.project();
      await docker('stop', ...(await containers()).filter((c) => ['web', 'api'].includes(serviceOf(c))).map((c) => c.Id));
      await docker('rm', (await migrations()).Id);
      await sql('drop owned by northgate_app');
      await sql('drop role northgate_app');
      await sql(`delete from flyway_schema_history where version = '202612250900'`);
      expect(await sql(`select count(*) from pg_roles where rolname = 'northgate_app'`)).toBe('0');
      writeFileSync(await passwordFile(), `DB_PASSWORD=${owner}\n`);

      await start();

      expect(await copy.project()).toBe(project);
      expect((await passwords()).owner === owner, 'the password of the owner is the same').toBe(true);
      expect(statSync(await passwordFile()).mode & 0o077, 'permissions of other users on the password file').toBe(0);
      expect(await stored()).toEqual(before);
      const policy = /"id": "([0-9a-f-]{36})"/.exec(before['policy'])![1];
      expect((await send('GET', `/policies/${policy}`, 200)).movements).toHaveLength(4);
      await send('POST', '/quotes', 201,
        {businessName: 'Later Shop', businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(1)});
    });

    test('S16_AC5 E16_AC2 E18_AC1 another run without changes restarts neither the database, the API, web nor Keycloak', async () => {
      const others = async () => (await containers()).filter((c) => serviceOf(c) !== 'migrations')
        .map((c) => `${serviceOf(c)} ${c.Id} ${c.State.Status} ${c.State.StartedAt}`).sort(byName);
      const before = await others();
      expect(before).toHaveLength(5);

      await start();

      expect(await others()).toEqual(before);
    });

    // The callback fails, and it is the only part of the step that writes a statement with a password.
    test('S16_AC3 when the user cannot be prepared, run.sh fails and no log has a password', async () => {
      const apis = await containers('api');
      await sql('alter database northgate set default_transaction_read_only = on');
      try {
        await expectStopped(await copy.run(), apis, 'read-only transaction');
      } finally {
        await sql('alter database northgate reset default_transaction_read_only');
      }
    });

    test('S16_AC3 when the statement that sets the password is cancelled, run.sh fails and no log has a password', async () => {
      await expectNoPasswordWhenStopped('pg_cancel_backend', 'canceling statement due to user request');
    });

    test('S16_AC3 when the connection that sets the password is terminated, run.sh fails and no log has a password', async () => {
      await expectNoPasswordWhenStopped('pg_terminate_backend', 'beforeMigrate.sql');
    });

    test('S16_AC3 a password with a quote works and no log has it', async () => {
      await start();
      const file = await passwordFile();
      const before = readFileSync(file, 'utf8');
      const half = () => randomUUID().replaceAll('-', '');
      const password = `${half()}'${half()}`;
      writeFileSync(file, before.replace(/^DB_APP_PASSWORD=.*$/m, () => `DB_APP_PASSWORD=${password}`));
      try {
        expect((await passwords()).backend === password, 'the password file has the new password').toBe(true);
        const {code, output} = await copy.run();
        await expectNoPasswordInLogs(output);
        expect(code, await masked(output)).toBe(0);

        const apis = await containers('api');
        expect(apis).toHaveLength(2);
        expect(apis.every((api) => api.Config.Env.includes(`DB_PASSWORD=${password}`)), 'both APIs have the new password').toBe(true);
        await send('POST', '/quotes', 201,
          {businessName: 'Quote Mark Shop', businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(1)});
        await expectNoPasswordInLogs(output);
      } finally {
        writeFileSync(file, before);
        await start();
      }
    });

    test('S16_AC3 when a migration fails, run.sh fails and no new API starts', async () => {
      const apis = await containers('api');
      const data = await stored();
      const migration = join(copy.checkout().path, MIGRATIONS, 'V299912312359__fails.sql');
      writeFileSync(migration, 'select 1/0;\n');
      try {
        await expectStopped(await copy.run(), apis, 'division by zero');
      } finally {
        rmSync(migration);
      }

      // Without it, the next run works.
      await start();
      expect((await migrations()).State.ExitCode).toBe(0);
      expect((await send('GET', '/health', 200)).status).toBe('UP');
      expect(await stored()).toEqual(data);
    });

    // Needs the logging block of S14.
    test('S16_AC3 S14_AC6 Docker keeps 3 files of 10 MB for the step', async () => {
      expect((await migrations()).HostConfig.LogConfig).toEqual({Type: 'json-file', Config: {'max-size': '10m', 'max-file': '3'}});
    });
  });

  test('S21_AC4 run.sh starts with a database from before the projects and keeps its data', async () => {
    await start();
    // The old database takes the place of the one of this copy. The user of the backend stays: it is not in a dump.
    await docker('stop', ...(await containers()).filter((c) => ['web', 'api'].includes(serviceOf(c))).map((c) => c.Id));
    await sql(`drop schema public cascade; create schema public authorization pg_database_owner;
      grant usage on schema public to public`);
    await sql(readFileSync(join(__dirname, 'before-layers.sql'), 'utf8'));
    const [history, rows] = [await rowsOf('flyway_schema_history', 'installed_rank'), await rowsOfTables()];
    expect(history).toHaveLength(7);
    expect(Object.values(rows).map((table) => table.length), 'rows of each table').toEqual([2, 1, 1, 2, 2, 2]);

    // Without the files of the old migrations, Flyway says that they are valid and the application starts. Only a
    // migration that did not run yet shows that the step finds the folder.
    const folder = join(copy.checkout().path, MIGRATIONS);
    writeFileSync(join(folder, 'V299912312358__app_after_layers.sql'), 'create table after_layers (id integer);\n');
    await start();
    expect(await sql(`select to_regclass('public.after_layers')`)).toBe('after_layers');

    // The rows and columns of before are the same. A later story may add a migration, and with it a column.
    const files = readdirSync(folder).filter((name) => name.startsWith('V'));
    const newHistory = await rowsOf('flyway_schema_history', 'installed_rank');
    expect(newHistory.slice(0, 7)).toEqual(history);
    expect(newHistory).toHaveLength(files.length);
    expect(await rowsOfTables()).toMatchObject(rows);

    const policy = await send('GET', '/policies/01a2a953-61f6-7c36-9668-d7912ab1ccae', 200);
    expect(policy).toMatchObject({number: 'NC-000001', businessName: 'Before Layers Shop', termEnd: '2027-12-24'});
    expect(policy.versions.map((version: {annualPremium: string}) => version.annualPremium)).toEqual(['630.00', '840.00']);
    expect(policy.movements.map(({type, amount}: {type: string; amount: string}) => [type, amount]))
      .toEqual([['ISSUE', '630.00'], ['ENDORSEMENT', '192.74']]);
    expect(await send('GET', '/quotes/01a2a953-6184-7db4-b9e7-1168d890aaa6', 200))
      .toMatchObject({businessName: 'Before Layers Bar', insuredValue: '600000.00'});

    // The old database can also be written, and the policy numbers go on.
    const {id} = await send('POST', '/quotes', 201,
      {businessName: 'After Layers Shop', businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(1)});
    expect(await send('POST', '/policies', 201, {quoteId: id}, {'Idempotency-Key': randomUUID()}))
      .toMatchObject({number: 'NC-000002'});
  });

  async function rowsOf(table: string, order: string): Promise<object[]> {
    return JSON.parse(await sql(`select coalesce(jsonb_agg(to_jsonb(t) order by ${order}), '[]') from ${table} t`));
  }

  async function rowsOfTables(): Promise<Record<string, object[]>> {
    const rows: Record<string, object[]> = {};
    for (const table of TABLES) {
      rows[table] = await rowsOf(table, 'id');
    }
    return rows;
  }
}

/** What to look for in a log. SQL writes a quote twice, so a password with a quote is not in it as it is. */
function parts(password: string): string[] {
  return password.split(`'`).filter((part) => part.length >= 16);
}

/** The entries of a log of PostgreSQL. A line that starts with a tab continues the one before. */
function entries(log: string): {pid: string; text: string}[] {
  return [...log.matchAll(/^\d{4}-\d\d-\d\d \S+ \S+ \[(\d+)\] (.*(?:\n\t.*)*)/gm)].map(([, pid, text]) => ({pid, text}));
}

async function logOf(container: Container): Promise<string> {
  const log = await execute('docker', ['logs', container.Id]);
  expect(log.code, `docker logs ${container.Name}`).toBe(0);
  // stdout, then stderr. Each service writes to only one of them after its first start, so new lines are at the end.
  return log.output;
}

function serviceOf(container: Container): string {
  return container.Config.Labels['com.docker.compose.service'];
}
