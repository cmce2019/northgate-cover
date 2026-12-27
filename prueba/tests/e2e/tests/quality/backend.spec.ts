import {expect, test} from '@playwright/test';
import {BACKEND, lineOf, Project, repeat, TESTS} from './project';

const MAIN = `${BACKEND}/domain/src/main/java/com/northgate/shared`;
const UNIT = `${TESTS}/unit/com/northgate/shared`;
const INTEGRATION = `${TESTS}/integration/com/northgate/shared`;
const ACCEPTANCE = `${TESTS}/integration/com/northgate/acceptance`;

test.describe.configure({timeout: 10 * 60_000});

let project: Project;

test.beforeAll(() => {
  project = new Project();
  project.removeJavaTests();
});

test.afterEach(() => project.remove(...[MAIN, UNIT, INTEGRATION, ACCEPTANCE].map((folder) => `${folder}/BrokenExample.java`)));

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

test('E12_AC5 E12_AC6 S37_AC8 Java with another format fails, the documented command corrects it and then the checks pass', async () => {
  const good = `package com.northgate.shared;

final class BrokenExample {

    int one() {
        return 1;
    }
}
`;
  const bad = good.replace('    int one() {\n        return 1;', '  int one( ) {\n      return 1;');
  // The format of the tests of the verifier is theirs.
  project.write(`${ACCEPTANCE}/BrokenExample.java`, bad);
  for (const folder of [MAIN, UNIT, INTEGRATION]) {
    project.write(`${folder}/BrokenExample.java`, bad);
    const result = await project.verify('backend');
    // Maven names a file from the folder of its project.
    expect(result.output, folder).toContain(`${folder.replace(/^.*?\/(domain|tests)\//, '')}/BrokenExample.java`);
    expect(result.output, folder).not.toContain('acceptance/BrokenExample.java');
    expect(result.code, result.output).not.toBe(0);
    project.remove(`${folder}/BrokenExample.java`);
  }
  for (const folder of [MAIN, UNIT, INTEGRATION]) {
    project.write(`${folder}/BrokenExample.java`, bad);
  }

  expect(project.read('README.md')).toContain('./mvnw -Pquality spotless:apply');
  const corrected = await project.in(BACKEND, './mvnw', '-Pquality', 'spotless:apply');
  expect(corrected.code, corrected.output).toBe(0);
  for (const folder of [MAIN, UNIT, INTEGRATION]) {
    expect(project.read(`${folder}/BrokenExample.java`), folder).toBe(good);
  }
  expect(project.read(`${ACCEPTANCE}/BrokenExample.java`)).toBe(bad);

  // The tests of the project already run in verify.sh itself: here only the checks before them.
  const passed = await project.in(BACKEND, './mvnw', '-B', '-ntp', '-Pquality', 'clean', 'compile');
  expect(passed.code, passed.output).toBe(0);
});

test.describe('S37 the project of the tests', () => {
  const SHOWN = `${UNIT}/ShownExampleTest.java`;
  const RULE = `${TESTS}/architecture/com/northgate/architecture/ShownExampleTest.java`;
  const PASSING = `${TESTS}/unit/com/northgate/policy/model/ShownExampleTest.java`;
  const MONEY = `${UNIT}/MoneyTest.java`;
  const source = (folder: string, tag: string, expected: number) => `package com.northgate.${folder};

import static org.junit.jupiter.api.Assertions.assertEquals;

${tag && 'import org.junit.jupiter.api.Tag;\n'}import org.junit.jupiter.api.Test;

${tag}class ShownExampleTest {

    @Test
    void this_one_is_run() {
        assertEquals(${expected}, 1 + 1);
    }
}
`;

  test.afterEach(() => project.remove(SHOWN, RULE, PASSING, MONEY));

  // Without its tests a build is green, so a part that does not run them would never be noticed.
  test('S37_AC8 ./verify.sh backend runs the tests of unit', async () => {
    project.write(SHOWN, source('shared', '', 3));
    const result = await project.verify('backend');
    expect(result.output).toContain('ShownExampleTest.this_one_is_run');
    expect(result.output).toContain('expected: <3> but was: <2>');
    expect(result.code, result.output).not.toBe(0);
  });

  test('S37_AC8 ./verify.sh architecture runs the tests with that tag, and only them', async () => {
    project.write(SHOWN, source('shared', '', 3));
    project.write(RULE, source('architecture', '@Tag("architecture")\n', 4));
    const result = await project.verify('architecture');
    expect(result.output).toContain('expected: <4> but was: <2>');
    expect(result.output).not.toContain('expected: <3> but was: <2>');
    expect(result.code, result.output).not.toBe(0);
  });

  test('S37_AC4 ./verify.sh backend fails when the mutation testing finds no class', async () => {
    const pom = `${TESTS}/pom.xml`;
    const before = project.read(pom);
    const filter = /<targetClasses>[^]*?<\/targetClasses>/;
    expect(before).toMatch(filter);
    project.write(PASSING, source('policy.model', '', 2));
    // The parts of S43 run before the domain, and without their tests they would fail first.
    project.write(pom, withoutParts(before).replace(filter, '<targetClasses><param>com.northgate.*.domain.*</param></targetClasses>'));
    try {
      const result = await project.verify('backend');
      expect(result.output).toContain('No mutations found');
      expect(result.code, result.output).not.toBe(0);
    } finally {
      project.write(pom, before);
    }
  });

  test('S43_AC4 ./verify.sh backend fails when the tests of Money notice nothing, also when the domain has no limit', async () => {
    const pom = `${TESTS}/pom.xml`;
    const before = project.read(pom);
    // The first one is the limit of the domain, which comes before the profiles. With it this copy would always fail.
    const limit = '<mutationThreshold>85</mutationThreshold>';
    expect(before).toContain(limit);
    project.write(MONEY, source('shared', '', 2).replaceAll('ShownExampleTest', 'MoneyTest'));
    project.write(pom, before.replace(limit, '<mutationThreshold>0</mutationThreshold>'));
    try {
      const result = await project.verify('backend');
      expect(result.output).toContain('Tests run: 1, Failures: 0, Errors: 0, Skipped: 0');
      expect(result.output).toMatch(/Mutation score of \d+ is below threshold of 85/);
      expect(result.code, result.output).not.toBe(0);
    } finally {
      project.write(pom, before);
    }
  });
});

/** The executions of PIT for the three parts of S43. */
function withoutParts(pom: string): string {
  return pom.replaceAll(/<execution>\s*<id>(money|use-cases|problem-advice)<\/id>[^]*?<\/execution>/g, '');
}

const WEB = `${BACKEND}/presentation/src/main/java/com/northgate/app/validation`;

test.describe('S21_AC5 the checks also see the project presentation', () => {
  test.afterEach(() => project.remove(`${WEB}/BrokenExample.java`));

  const BROKEN = [
    {
      name: 'another format',
      line: null,
      source: `package com.northgate.app.validation;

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
      source: `package com.northgate.app.validation;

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
      source: `package com.northgate.app.validation;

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
      project.write(`${WEB}/BrokenExample.java`, source);
      const result = await project.verify('backend');
      expect(result.output).toMatch(line === null ? /BrokenExample\.java/ : reported(lineOf(source, line)));
      expect(result.code, result.output).not.toBe(0);
    });
  }
});

test.describe('S21_AC2 a class that breaks the direction of the layers does not compile', () => {
  const ENTITY = 'com.northgate.policy.entity';
  const WRONG = [
    {layer: 'domain', folder: 'policy/model', uses: 'Spring', type: 'org.springframework.stereotype.Component'},
    {layer: 'application', folder: 'policy/service', uses: 'JPA', type: 'jakarta.persistence.Entity'},
    {layer: 'application', folder: 'policy/service', uses: 'persistence', type: `${ENTITY}.PolicyEntity`},
    {layer: 'presentation', folder: 'policy/controller', uses: 'persistence', type: `${ENTITY}.PolicyEntity`},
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
