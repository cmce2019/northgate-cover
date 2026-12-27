import {expect, test} from '@playwright/test';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout} from './checkout';

/*
 * With Bake, Compose 2.37.0 to 2.38.2 starts the code of the build before, and `reset` leaves the images. With the descriptions of a build,
 * Docker 29 gives the same code another image each time, so each start replaces the containers. `run.spec.ts` shows both only with the
 * versions that have the faults. This test shows on every machine what Compose gets, with a false Docker: nothing starts.
 */
const FROM_OUTSIDE: Record<string, NodeJS.ProcessEnv> = {
  'nothing set': {COMPOSE_BAKE: undefined, BUILDX_NO_DEFAULT_ATTESTATIONS: undefined},
  'other values set': {COMPOSE_BAKE: 'true', BUILDX_NO_DEFAULT_ATTESTATIONS: '0'},
};

for (const [name, env] of Object.entries(FROM_OUTSIDE)) {
  test(`E05_AC5 run.sh never lets Compose build with Bake, with ${name} by the person`, async () => {
    const checkout = new Checkout();
    try {
      const calls = join(checkout.path, 'calls.txt');
      // No volume exists, and everything else works.
      checkout.replaceTool('docker', `if [ "$1" = compose ]; then
  echo "bake=\${COMPOSE_BAKE-unset} no-attestations=\${BUILDX_NO_DEFAULT_ATTESTATIONS-unset} $*" >> "${calls}"
fi
[ "$1" != volume ]`);
      for (const [args, command] of [[[], 'up'], [['stop'], 'stop'], [['reset'], 'down']] as const) {
        writeFileSync(calls, '');
        const result = await checkout.run('run.sh', [...args], {PATH: `${checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`, ...env});
        expect(result.code, result.output).toBe(0);
        const lines = readFileSync(calls, 'utf8').trimEnd().split('\n');
        expect(lines.filter((line) => line.split(' ').includes(command)), `calls of docker compose ${command}`).not.toEqual([]);
        expect(lines.filter((line) => !line.startsWith('bake=false no-attestations=1 compose ')), 'calls without the settings').toEqual([]);
      }
    } finally {
      checkout.delete();
    }
  });
}
