import { expect } from '@playwright/test';
import { dockerLines, execute } from '../checkout';

const SERVICES = ['db', 'api', 'web', 'keycloak'] as const;
export type Service = (typeof SERVICES)[number];
export type LogLine = Record<string, unknown>;

/** The logs of one copy of the application at one moment. An API has the logs of its instances one after another. */
export class Logs {
  constructor(private readonly texts: Record<Service, string>) {}

  /** Lines with `event` `request`. A line of the API or Nginx that starts as JSON and is not valid fails the test. */
  requestLines(service: 'api' | 'web', correlationId?: string): LogLine[] {
    return requestLines(this.texts[service]).filter(
      (line) => correlationId === undefined || line['correlationId'] === correlationId,
    );
  }

  text(service: Service): string {
    return this.texts[service];
  }

  /** Each marker that a log contains, with the first line that has it. Upper and lower case are the same. */
  linesWith(markers: Record<string, string>): string[] {
    return SERVICES.flatMap((service) =>
      Object.entries(markers).flatMap(([name, marker]) => {
        const found = this.texts[service].split('\n').find((line) => line.toLowerCase().includes(marker.toLowerCase()));
        return found === undefined ? [] : [`${service} has ${name}: ${found.slice(0, 600)}`];
      }),
    );
  }
}

/** The containers of the copy that publishes a port. */
export class Containers {
  private constructor(readonly ids: Record<Service, string[]>, private readonly url: string) {}

  static async of(port: number): Promise<Containers> {
    const [project, ...others] = await dockerLines(
      'ps', '--filter', `publish=${port}`, '--format', '{{.Label "com.docker.compose.project"}}',
    );
    expect(project, `the project that publishes the port ${port}`).toMatch(/^\S+$/);
    expect(others).toEqual([]);
    const ids = {} as Record<Service, string[]>;
    for (const service of SERVICES) {
      ids[service] = await dockerLines(
        'ps', '-aq', '--no-trunc',
        '--filter', `label=com.docker.compose.project=${project}`,
        '--filter', `label=com.docker.compose.service=${service}`,
      );
    }
    expect(SERVICES.map((service) => ids[service].length), SERVICES.join()).toEqual([1, 2, 1, 1]);
    return new Containers(ids, `http://localhost:${port}`);
  }

  get all(): string[] {
    return SERVICES.flatMap((service) => this.ids[service]);
  }

  /**
   * The logs, when they are complete for every request that was answered before. A line is written after its answer, so
   * this sends later requests until Nginx and every running API instance have the line of one of them.
   */
  async complete(): Promise<Logs> {
    const waiting = new Set([...(await this.running(this.ids.api)), ...this.ids.web]);
    const sent = new Set<string>();
    const limit = performance.now() + 30_000;
    while (waiting.size > 0) {
      expect(performance.now(), `containers without the line of a later request: ${[...waiting].join(' ')}`).toBeLessThan(limit);
      const response = await fetch(`${this.url}/api/v1/quotes/later-request`);
      await response.arrayBuffer();
      sent.add(response.headers.get('x-correlation-id') ?? '');
      await new Promise((resolve) => setTimeout(resolve, 250));
      for (const id of waiting) {
        if (requestLines(await logOf(id)).some((line) => sent.has(String(line['correlationId'])))) {
          waiting.delete(id);
        }
      }
    }
    const texts = {} as Record<Service, string>;
    for (const service of SERVICES) {
      texts[service] = (await Promise.all(this.ids[service].map(logOf))).join('\n');
    }
    return new Logs(texts);
  }

  private async running(ids: string[]): Promise<string[]> {
    return dockerLines('inspect', '--format', '{{if .State.Running}}{{.Id}}{{end}}', ...ids);
  }
}

/** Both streams: the errors of Nginx and everything of PostgreSQL are on the second one. */
async function logOf(container: string): Promise<string> {
  const { code, output } = await execute('docker', ['logs', container]);
  expect(code, output).toBe(0);
  return output;
}

function requestLines(log: string): LogLine[] {
  return log
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as LogLine)
    .filter((line) => line['event'] === 'request');
}
