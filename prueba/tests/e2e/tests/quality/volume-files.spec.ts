import {readdirSync, readFileSync} from 'node:fs';
import {basename, join, relative, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {isMap, isScalar, parseAllDocuments, visit} from 'yaml';
import {filesInGit} from '../terraform/repository';

/*
 * Docker before 29.5.0 cannot mount a single file of a volume at a place where the image has something: it first copies that into the volume,
 * and expects a folder (S48). GitHub has 28.0.4. `nocopy` leaves that step out. A name does not say if it is a file or a folder, nor what the
 * image has, so every `subpath` needs it. It only reads files. A mount that code puts together from parts of several places is not seen here.
 */
const ROOT = resolve(__dirname, '../../../../..');
const TESTS = 'prueba/tests/e2e/tests';
/** This file: its examples are wrong on purpose. */
const EXAMPLES = `${TESTS}/quality/${basename(__filename)}`;

const DEPTH: Record<string, number> = {'{': 1, '}': -1};

/** The text between the brackets { } around a place. */
function objectAround(code: string, place: number): string {
  let start = place;
  for (let open = 1; start > 0 && open > 0;) {
    start--;
    open -= DEPTH[code[start]] ?? 0;
  }
  let end = place;
  for (let open = 1; end < code.length && open > 0; end++) {
    open += DEPTH[code[end]] ?? 0;
  }
  return code.slice(start, end);
}

/** The places in code with a `subpath` in an object, or in an option such as `--mount type=volume,volume-subpath=a`. */
function placesInCode(text: string): number[] {
  const code = text.replace(/(?<=^|\s)(?:\/\*[\s\S]*?\*\/|\/\/.*)/gm, (comment) => comment.replace(/[^\n]/g, ' '));
  const objects = [...code.matchAll(/(?<![\w$-])(['"]?)subpath\1(?=\s*(?:[:,}]|=[^=]))/g)]
    .filter(({index}) => !/\bnocopy['"]?\s*:\s*true\b/.test(objectAround(code, index)));
  const options = [...code.matchAll(/[^\s'"`]*\bvolume-subpath=[^\s'"`]*/g)].filter(([option]) => !/\bvolume-nocopy(?:=true|=1)?(?:,|$)/.test(option));
  return [...objects, ...options].map(({index}) => index);
}

function placesInYaml(text: string): number[] {
  const found: number[] = [];
  for (const document of parseAllDocuments(text)) {
    visit(document, {Pair: (_, {key}, path) => {
      const map = path.at(-1);
      if (isScalar(key) && key.value === 'subpath' && isMap(map) && map.get('nocopy') !== true) {
        found.push(key.range![0]);
      }
    }});
  }
  return found;
}

/** `file:line` of each volume with `subpath` and without `nocopy`. */
function withoutNocopy(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([file, text]) => (/\.ya?ml$/.test(file) ? placesInYaml(text) : placesInCode(text))
    .map((index) => text.slice(0, index).split('\n').length).sort((one, other) => one - other).map((line) => `${file}:${line}`));
}

test('S48_AC1 every volume with a subpath has nocopy in the tests and the Compose files, and one without it is found with its file and line', async () => {
  const wrong = {
    'file.ts': 'const mounts = [\n  {type: \'volume\', source: \'files\', target, volume: {subpath: \'a.crt\'}},\n];\n',
    'template.ts': 'const volume = {\n  read_only: true,\n  volume: {subpath: `mount-${index}`}, nocopy: true};\n',
    'false.ts': 'const volume = {subpath: \'a\', nocopy: false};\n',
    'comment.ts': 'const volume = {subpath: \'a\'}; // nocopy: true\nconst other = {\n  /* nocopy: true */\n  "subpath": \'a\',\n};\n',
    'neighbour.ts': 'const volumes = [{subpath: \'a\', nocopy: true}, {subpath: \'b\'},\n  {subpath}];\n',
    'later.ts': 'function add() {\n  volume.subpath = \'a\';\n}\n',
    'option.ts': 'docker(\'run\',\n  \'--mount\', `type=volume,source=${files},target=/a,volume-subpath=a`, IMAGE);\n',
    'option.sh': 'docker run --mount type=volume,source=a,target=/a,volume-subpath=a,volume-nocopy=false b\n',
    'compose.yaml': 'services:\n  web:\n    volumes:\n      - type: volume\n        volume:\n          subpath: a\n      - {type: volume, volume: {nocopy: false, subpath: b}}\n',
  };
  expect(withoutNocopy(wrong)).toEqual(['file.ts:2', 'template.ts:3', 'false.ts:1', 'comment.ts:1', 'comment.ts:4', 'neighbour.ts:1', 'neighbour.ts:2',
    'later.ts:2', 'option.ts:2', 'option.sh:1', 'compose.yaml:6', 'compose.yaml:7']);
  const right = {
    'right.ts': '// {subpath: \'a\'} fails\nconst volumes = [{subpath: `mount-${index}`, nocopy: true}, {\n  "nocopy": true,\n  "subpath": \'a\',\n}];\n',
    'option.sh': 'docker run --mount type=volume,volume-subpath=a,volume-nocopy b\ndocker run --mount type=volume,volume-nocopy=true,volume-subpath=a b\n',
    'compose.yaml': '# subpath: a\nvolumes:\n  - type: volume\n    volume:\n      subpath: a\n      nocopy: true\n  - {type: volume, source: b, target: /b}\n',
    // Kubernetes writes it in another way, and copies nothing.
    'pod.yaml': 'volumeMounts:\n  - {name: files, mountPath: /a, subPath: a}\n',
  };
  expect(withoutNocopy(right)).toEqual([]);

  const ofTheTests = readdirSync(join(ROOT, TESTS), {withFileTypes: true, recursive: true})
    .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]s|sh|ya?ml|json)$/.test(entry.name)).map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
  const ofCompose = (await filesInGit(ROOT)).filter((file) => /(?:^|\/)(?:docker-)?compose[^/]*\.ya?ml$/.test(file));
  expect(ofCompose).toEqual(expect.arrayContaining(['compose.yaml', 'extras/infra/page/compose.yaml']));
  const looked = [...new Set([...ofTheTests, ...ofCompose])].filter((file) => file !== EXAMPLES);
  const texts = Object.fromEntries(looked.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]));
  // The volume of E13, so that a search in no file does not pass.
  expect(texts[`${TESTS}/remote/remote-page.ts`]).toMatch(/\bsubpath: /);
  expect(withoutNocopy(texts)).toEqual([]);
});
