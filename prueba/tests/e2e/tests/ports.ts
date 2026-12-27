import {createConnection, createServer, type Server} from 'node:net';

/*
 * Several runs of these tests work on one computer at once. A port that only looks free can be in use by another run a moment later, so every
 * test that needs a port before something listens there takes it here.
 *
 * Who has port N listens at N + PORTS, its lock, until `release`. N itself stays closed until the test uses it. The system ends the lock of a
 * run that was killed. Both halves are above the ports of the scripts (28280 + HARNESS_SLOT), below the ones that Linux (32768) and macOS (49152)
 * give to connections, and below 30100, from which the tests before this file chose theirs without a lock.
 */
const [FIRST_PORT, PORTS] = [28_900, 600];

const answers = (host: string, port: number): Promise<boolean> => new Promise((done) => {
  const socket = createConnection({host, port});
  socket.on('connect', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});

/** The lock of this port, or nothing when somebody has it. */
function lockOf(port: number): Promise<Server | undefined> {
  return new Promise((done, fail) => {
    const lock = createServer((socket) => socket.destroy());
    lock.once('error', (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE' ? done(undefined) : fail(error));
    // Without `unref` a test that forgets its port would keep its process.
    lock.listen(port + PORTS, '127.0.0.1', () => done(lock.unref()));
  });
}

/** A port at which nothing answers, at none of the two addresses of localhost, and that no other test gets before `release`. */
export class ReservedPort {
  private constructor(readonly port: number, private readonly lock: Server) {}

  static async reserve(): Promise<ReservedPort> {
    const start = Math.floor(Math.random() * PORTS);
    for (let step = 0; step < PORTS; step++) {
      const reserved = await ReservedPort.take(FIRST_PORT + (start + step) % PORTS);
      if (reserved) {
        return reserved;
      }
    }
    throw new Error(`No port from ${FIRST_PORT} to ${FIRST_PORT + PORTS - 1} is free`);
  }

  /** This port, or nothing when another test has it or any program answers there. */
  static async take(port: number): Promise<ReservedPort | undefined> {
    const lock = await lockOf(port);
    if (!lock) {
      return undefined;
    }
    const reserved = new ReservedPort(port, lock);
    // First the lock: a test that had the port until now has closed it before it gave the lock back.
    if (await answers('127.0.0.1', port) || await answers('::1', port)) {
      await reserved.release();
      return undefined;
    }
    return reserved;
  }

  /** After the last program of the test at this port has ended. */
  async release(): Promise<void> {
    await new Promise((done) => this.lock.close(done));
  }
}
