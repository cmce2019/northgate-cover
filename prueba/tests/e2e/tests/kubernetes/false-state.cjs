/*
 * What the false Docker of script.spec.ts shows at this moment. The programs and the test read it here, so both see the same.
 *
 * The clock is the real one plus the time that false-clock.sh did not wait. A node that Docker removes goes through its states by this
 * clock and not by calls, as the real one does when the command that asked for it is gone.
 */
const {existsSync, readFileSync} = require('node:fs');
const {join} = require('node:path');

/** The milliseconds that the scripts of a Docker did not wait, or only one of them. */
function skipped(folder, run) {
  const file = join(folder, 'skipped.txt');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => line.split(' ')) : [];
  return lines.filter(([id]) => run === undefined || id === run).reduce((sum, [, hundredths]) => sum + Number(hundredths) * 10, 0);
}

const now = (folder) => Date.now() + skipped(folder);

/**
 * The container of the node with its state, or no node. `removal` has the seconds that it stays `running`, `removing` and `dead`. Docker 29.5.2
 * was `running` for up to 7 s, and never `dead` for `inspect`. `appears` is a node that Docker makes after the program that asked for it is
 * gone: it is there `after` seconds from the first `docker ps` that did not show it, and until then only its name is taken.
 */
function look(folder) {
  const {appears, ...found} = JSON.parse(readFileSync(join(folder, 'node.json'), 'utf8')) ?? {};
  const [node, nothing] = [found.id ? found : null, {node: null, state: ''}];
  if (appears && (appears.start === undefined || now(folder) < appears.start + appears.after * 1000)) return {...nothing, isNameFree: false};
  if (!node?.removal) return {node, state: node?.isRunning ? 'running' : 'exited', isNameFree: !node};
  const {start, running, removing, dead} = node.removal;
  const seconds = (now(folder) - start) / 1000;
  if (seconds >= running + removing + dead) return {...nothing, isNameFree: true};
  const state = seconds < running ? 'running' : seconds < running + removing ? 'removing' : 'dead';
  return {node: {...node, isRunning: state === 'running'}, state, isNameFree: false};
}

module.exports = {look, now, skipped};
