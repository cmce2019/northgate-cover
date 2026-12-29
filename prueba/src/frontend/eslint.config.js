// @ts-check
const { readdirSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const eslint = require('@eslint/js');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');
const importX = require('eslint-plugin-import-x');

// The code of the page and its unit tests, which have the same folders. The rules are the same in both places.
const places = ['./src/app', '../../tests/frontend'];
/** @param {string} folder */
const inBoth = (folder) => places.map((place) => `${place}/${folder}`);

// One zone for each feature, so that a new one needs no change here. The folder may not exist yet.
const features = new Set(
  inBoth('features')
    .map((folder) => join(__dirname, folder))
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name),
);
const zones = [
  ...[...features].map((name) => ({
    target: inBoth(`features/${name}`),
    from: inBoth('features'),
    except: [`./${name}`],
    message: 'A feature never imports another feature.',
  })),
  {
    target: inBoth('shared'),
    from: [...inBoth('core'), ...inBoth('features')],
    message: 'shared imports from neither core nor features.',
  },
  { target: inBoth('core'), from: inBoth('features'), message: 'core never imports a feature.' },
];

// The version of the API is written once. The whole text is searched, so comments and templates are no special case.
const apiAddress = {
  meta: {
    type: /** @type {const} */ ('problem'),
    messages: { written: 'Use API of core/api-address, also in a comment or a template.' },
    schema: [],
  },
  /** @param {import('eslint').Rule.RuleContext} context */
  create: (context) => ({
    Program() {
      const { sourceCode } = context;
      for (const { index, 0: found } of sourceCode.text.matchAll(/\/api\/v/g)) {
        context.report({
          loc: {
            start: sourceCode.getLocFromIndex(index),
            end: sourceCode.getLocFromIndex(index + found.length),
          },
          messageId: 'written',
        });
      }
    },
  }),
};

module.exports = tseslint.config(
  {
    files: ['**/*.ts'],
    ignores: ['src/app/api/**'],
    extends: [eslint.configs.recommended, ...tseslint.configs.strict, ...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    plugins: { 'import-x': importX },
    settings: {
      'import-x/resolver-next': [
        // TypeScript accepts './x.js' for x.ts. An import that is not resolved passes the rule on imports in silence.
        importX.createNodeResolver({ extensions: ['.ts', '.js'], extensionAlias: { '.js': ['.ts', '.js'] } }),
      ],
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Angular components often have only a template.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      'max-lines-per-function': ['error', { max: 60 }],
      complexity: ['error', 10],
      'import-x/no-restricted-paths': ['error', { basePath: __dirname, zones }],
    },
  },
  {
    // One file, one job. The client of the API is generated; its other files count.
    files: ['**/*.ts'],
    ignores: ['**/*.spec.ts', 'src/app/api/schema.ts'],
    // The block above does not read the other files of api/.
    languageOptions: { parser: tseslint.parser },
    rules: { 'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }] },
  },
  {
    // A describe block holds all its tests.
    files: ['**/*.spec.ts'],
    rules: { 'max-lines-per-function': 'off' },
  },
  {
    files: ['**/*.ts', '**/*.html'],
    // The last one: the inline templates of a test are files of their own below it.
    ignores: ['src/app/core/api-address.ts', 'src/app/api/**', '**/*.spec.ts', '**/*.spec.ts/**'],
    plugins: { northgate: { rules: { 'api-address': apiAddress } } },
    rules: { 'northgate/api-address': 'error' },
  },
  {
    // The pages and parts of a feature are in the folder of their task. A second block with this rule for the same
    // files would replace this one in silence: add another entry here.
    files: ['src/app/features/*/*.ts', 'features/*/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Decorator[expression.callee.name="Component"]',
          message: 'Put the component in a folder of the feature, such as list/ or details/.',
        },
      ],
    },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
