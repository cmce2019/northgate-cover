import {expect, test} from '@playwright/test';
import {BACKEND, lineOf, Project, repeat} from './project';

const MAIN = `${BACKEND}/domain/src/main/java/com/northgate/shared`;
const TEST = `${BACKEND}/domain/src/test/java/com/northgate/shared`;

test.describe.configure({timeout: 10 * 60_000});

let project: Project;

test.beforeAll(() => {
  project = new Project();
  project.removeJavaTests();
});

test.afterEach(() => project.remove(`${MAIN}/BrokenExample.java`, `${TEST}/BrokenExample.java`));

test.afterAll(() => project.delete());

const DEFECTS = [
  {
    name: 'a BigDecimal compared with ==',
    line: 'return amount == other;',
    source: `package com.northgate.shared;

import java.math.BigDecimal;

final class BrokenExample {

    boolean same(BigDecimal amount, BigDecimal other) {
        return amount == other;
    }
}
`,
  },
  {
    name: 'an ignored result',
    line: 'amount.add(other);',
    source: `package com.northgate.shared;

import java.math.BigDecimal;

final class BrokenExample {

    BigDecimal total(BigDecimal amount, BigDecimal other) {
        amount.add(other);
        return amount;
    }
}
`,
  },
  {
    name: 'a warning of the compiler',
    line: 'List names',
    source: `package com.northgate.shared;

import java.util.List;

final class BrokenExample {

    int count(List names) {
        return names.size();
    }
}
`,
  },
  {
    name: 'a warning of Error Prone',
    line: 'public String toString()',
    source: `package com.northgate.shared;

final class BrokenExample {

    public String toString() {
        return "example";
    }
}
`,
  },
];

for (const {name, line, source} of DEFECTS) {
  test(`E12_AC1 ${name} fails with its file and line`, async () => {
    project.write(`${MAIN}/BrokenExample.java`, source);
    const result = await project.verify('backend');
    expect(result.output).toMatch(reported(lineOf(source, line)));
    expect(result.code, result.output).not.toBe(0);
  });
}

test('E12_AC2 a method of 41 lines fails and one of 40 does not', async () => {
  // The signature and the closing brace are lines of the method too.
  const method = (name: string, lines: number) => `
    int ${name}(int value) {
        int result = value;
${repeat(lines - 4, (index) => `        result += ${index};\n`)}        return result;
    }
`;
  const source = `package com.northgate.shared;

final class BrokenExample {
${method('allowed', 40)}${method('tooLong', 41)}}
`;
  project.write(`${MAIN}/BrokenExample.java`, source);
  const result = await project.verify('backend');
  expect(result.output).toMatch(reported(lineOf(source, 'int tooLong(')));
  expect(result.output).not.toMatch(reported(lineOf(source, 'int allowed(')));
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC2 a complexity of 11 fails, and 10 or an exception written next to the method does not', async () => {
  const method = (name: string, ifs: number, annotation = '') => `
${annotation}    int ${name}(int value) {
${repeat(ifs, (index) => `        if (value == ${index}) {\n            return ${index + 1};\n        }\n`)}        return 0;
    }
`;
  // One path, and one more for each "if".
  const source = `package com.northgate.shared;

final class BrokenExample {
${method('allowed', 9)}${method('tooComplex', 10)}${method('excepted', 10, '    @SuppressWarnings("checkstyle:CyclomaticComplexity")\n')}}
`;
  project.write(`${MAIN}/BrokenExample.java`, source);
  const result = await project.verify('backend');
  expect(result.output).toMatch(reported(lineOf(source, 'int tooComplex(')));
  expect(result.output).not.toMatch(reported(lineOf(source, 'int allowed(')));
  expect(result.output).not.toMatch(reported(lineOf(source, '@SuppressWarnings')));
  expect(result.output).not.toMatch(reported(lineOf(source, 'int excepted(')));
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC5 E12_AC6 Java with another format fails, the documented command corrects it and then the checks pass', async () => {
  const good = `package com.northgate.shared;

final class BrokenExample {

    int one() {
        return 1;
    }
}
`;
  const bad = good.replace('    int one() {\n        return 1;', '  int one( ) {\n      return 1;');
  for (const folder of [MAIN, TEST]) {
    project.write(`${folder}/BrokenExample.java`, bad);
    const result = await project.verify('backend');
    expect(result.output, folder).toContain('BrokenExample.java');
    expect(result.code, result.output).not.toBe(0);
    if (folder === MAIN) {
      project.remove(`${folder}/BrokenExample.java`);
    }
  }
  project.write(`${MAIN}/BrokenExample.java`, bad);

  expect(project.read('README.md')).toContain('./mvnw -Pquality spotless:apply');
  const corrected = await project.in(BACKEND, './mvnw', '-Pquality', 'spotless:apply');
  expect(corrected.code, corrected.output).toBe(0);
  expect(project.read(`${MAIN}/BrokenExample.java`)).toBe(good);
  expect(project.read(`${TEST}/BrokenExample.java`)).toBe(good);

  // The tests of the project already run in verify.sh itself: here only the checks before them.
  const passed = await project.in(BACKEND, './mvnw', '-B', '-ntp', '-Pquality', 'clean', 'compile');
  expect(passed.code, passed.output).toBe(0);
});

const WEB = `${BACKEND}/presentation/src/main/java/com/northgate/app/web/validation`;

test.describe('S21_AC5 the checks also see the project presentation', () => {
  let withDomainTests: Project;

  test.beforeAll(() => {
    withDomainTests = new Project();
    withDomainTests.removeJavaTests('domain');
  });

  test.afterEach(() => withDomainTests.remove(`${WEB}/BrokenExample.java`));

  test.afterAll(() => withDomainTests.delete());

  const BROKEN = [
    {
      name: 'another format',
      line: null,
      source: `package com.northgate.app.web.validation;

final class BrokenExample {

  int one( ) {
      return 1;
    }
}
`,
    },
    {
      name: 'a method of 41 lines',
      line: 'int tooLong(',
      source: `package com.northgate.app.web.validation;

final class BrokenExample {

    int tooLong(int value) {
        int result = value;
${repeat(37, (index) => `        result += ${index};\n`)}        return result;
    }
}
`,
    },
    {
      name: 'an ignored result',
      line: 'amount.add(other);',
      source: `package com.northgate.app.web.validation;

import java.math.BigDecimal;

final class BrokenExample {

    BigDecimal total(BigDecimal amount, BigDecimal other) {
        amount.add(other);
        return amount;
    }
}
`,
    },
  ];

  for (const {name, line, source} of BROKEN) {
    test(`S21_AC5 ${name} in presentation fails with its file`, async () => {
      withDomainTests.write(`${WEB}/BrokenExample.java`, source);
      const result = await withDomainTests.verify('backend');
      expect(result.output).toMatch(line === null ? /BrokenExample\.java/ : reported(lineOf(source, line)));
      expect(result.code, result.output).not.toBe(0);
    });
  }
});

test.describe('S21_AC2 a class that breaks the direction of the layers does not compile', () => {
  const ENTITY = 'com.northgate.policy.infrastructure.persistence.entity';
  const WRONG = [
    {layer: 'domain', folder: 'policy/domain/model', uses: 'Spring', type: 'org.springframework.stereotype.Component'},
    {layer: 'application', folder: 'policy/application/service', uses: 'JPA', type: 'jakarta.persistence.Entity'},
    {layer: 'application', folder: 'policy/application/service', uses: 'persistence', type: `${ENTITY}.PolicyEntity`},
    {layer: 'presentation', folder: 'policy/infrastructure/web/controller', uses: 'persistence', type: `${ENTITY}.PolicyEntity`},
  ];

  for (const {layer, folder, uses, type} of WRONG) {
    test(`S21_AC2 ${layer} cannot use ${uses}`, async () => {
      const file = `${BACKEND}/${layer}/src/main/java/com/northgate/${folder}/BrokenExample.java`;
      const source = `package com.northgate.${folder.replaceAll('/', '.')};

import ${type};

final class BrokenExample {

    Class<?> used() {
        return ${type.split('.').at(-1)}.class;
    }
}
`;
      project.write(file, source);
      try {
        const result = await project.in(BACKEND, './mvnw', '-B', '-ntp', 'compile');
        const missing = type.slice(0, type.lastIndexOf('.')).replaceAll('.', '\\.');
        expect(result.output).toMatch(
          new RegExp(`BrokenExample\\.java:\\[${lineOf(source, 'import ')},\\d+\\] package ${missing} does not exist`));
        expect(result.code, result.output).not.toBe(0);
      } finally {
        project.remove(file);
      }
    });
  }

  // The message above is also given for a name that is wrong. persistence itself can use this class.
  test('S21_AC2 the class of persistence that the examples use exists and is public', () => {
    const name = `${ENTITY}.PolicyEntity`;
    const source = project.read(`${BACKEND}/persistence/src/main/java/${name.replaceAll('.', '/')}.java`);
    expect(source).toMatch(/^public (final )?class PolicyEntity\b/m);
  });
});

/** File and line as the compiler ("File.java:[7,9]") or Checkstyle ("File.java:7:9") write them. */
function reported(line: number): RegExp {
  return new RegExp(`BrokenExample\\.java:\\[?${line}\\b`);
}
