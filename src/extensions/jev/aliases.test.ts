import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTsconfigAliases } from './aliases.ts';

test('parses tsconfig.json aliases with JSONC comments and trailing commas', () => {
  const aliases = parseTsconfigAliases(
    [
      '{',
      '  // line comment',
      '  "compilerOptions": {',
      '    "baseUrl": ".",',
      '    /* block comment */',
      '    "paths": {',
      '      "@/*": ["src/*"],',
      '      "@shared": ["src/shared/index.ts"],',
      '    },',
      '  },',
      '}',
    ].join('\n'),
  );

  assert.deepEqual(aliases, [
    { prefix: '@/', suffix: '', wildcard: true, targets: ['src/*'] },
    {
      prefix: '@shared',
      suffix: '',
      wildcard: false,
      targets: ['src/shared/index.ts'],
    },
  ]);
});

test('rejects a tsconfig that is not valid JSON once comments are removed', () => {
  assert.throws(
    () => parseTsconfigAliases('{ broken json'),
    /invalid tsconfig/u,
  );
});

test('resolves targets against baseUrl and drops unusable path entries', () => {
  const aliases = parseTsconfigAliases(
    JSON.stringify({
      compilerOptions: {
        baseUrl: 'src',
        paths: {
          '@/*': ['lib/*'],
          '@two/*/x/*': ['one/*'],
          '@empty': ['   '],
          '@scalar': 'src/index.ts',
        },
      },
    }),
  );

  assert.deepEqual(aliases, [
    {
      prefix: '@/',
      suffix: '',
      wildcard: true,
      targets: ['src/lib/*'],
    },
  ]);
});

test('returns nothing when there is no compilerOptions, baseUrl or paths', () => {
  assert.deepEqual(parseTsconfigAliases('{}'), []);
  assert.deepEqual(
    parseTsconfigAliases('{"compilerOptions":{"baseUrl":"."}}'),
    [],
  );
  assert.deepEqual(parseTsconfigAliases('[1,2]'), []);
});
