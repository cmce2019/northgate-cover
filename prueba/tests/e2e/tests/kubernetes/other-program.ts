import {createServer, type Server} from 'node:http';
import {createConnection, type AddressInfo} from 'node:net';

/** Below the ports that a system gives to connections, so that none of them takes one between the search and its use. */
const [FIRST_PORT, PORTS] = [30_100, 2_500];

const answers = (host: string, port: number): Promise<boolean> => new Promise((done) => {
  const socket = createConnection({host, port});
  socket.on('connect', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});

/** A port at which nothing answers, at none of the two addresses of localhost. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = FIRST_PORT + Math.floor(Math.random() * PORTS);
    if (!await answers('127.0.0.1', port) && !await answers('::1', port)) {
      return port;
    }
  }
}

/** A web server of the test. Without `log` it is any other program that answers 200 to everything, also what the API says of its health. */
export class WebServer {
  private constructor(private readonly server: Server) {}

  static async start(host: string, port: number, log?: (path: string) => void): Promise<WebServer> {
    const server = createServer((request, response) => {
      const path = (request.url ?? '').split('?')[0];
      const isHealth = path === '/api/v1/health';
      response.writeHead(isHealth || !log ? 200 : 404, {'Content-Type': 'application/json'}).end(isHealth || !log ? '{"status":"UP"}' : '{"code":"NOT_FOUND"}');
      log?.(path);
    });
    await new Promise<void>((done, fail) => {
      server.on('error', fail);
      server.listen({host, port, ipv6Only: true}, done);
    });
    return new WebServer(server);
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }
}
