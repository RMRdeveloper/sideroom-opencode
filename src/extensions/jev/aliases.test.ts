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

test('rejects non-object shapes and skips malformed path entries', () => {
  for (const raw of [
    'null',
    '42',
    '"text"',
    '[]',
    '{"compilerOptions":null}',
    '{"compilerOptions":[]}',
    '{"compilerOptions":{"paths":[]}}',
    '{"compilerOptions":{"paths":null}}',
    '{"compilerOptions":{"paths":"bad"}}',
    '{"compilerOptions":{"paths":{"a":"not-a-list","b":[],"c":[" "],"d":["src/d.ts"]}}}',
  ]) {
    const parsed = parseTsconfigAliases(raw);
    assert.ok(Array.isArray(parsed), raw);
  }
  assert.deepEqual(
    parseTsconfigAliases(
      '{"compilerOptions":{"baseUrl":"   ","paths":{"a":["src/a.ts"],"b/*":["src/*"],"c/*/two/*":["one/*"]}}}',
    ),
    [
      { prefix: 'a', suffix: '', wildcard: false, targets: ['src/a.ts'] },
      { prefix: 'b/', suffix: '', wildcard: true, targets: ['src/*'] },
    ],
  );
  assert.deepEqual(
    parseTsconfigAliases(
      '{"compilerOptions":{"paths":{"a":"bad","b":[],"c":[" "],"d":["src/d.ts"]}}}',
    ),
    [{ prefix: 'd', suffix: '', wildcard: false, targets: ['src/d.ts'] }],
  );
});

test('strips comments safely around strings, escapes, and trailing commas', () => {
  const wildcard = parseTsconfigAliases(
    [
      '{',
      '  "compilerOptions": {',
      '    "baseUrl": "src//kept",',
      '    "paths": {',
      '      "@/*/suffix": ["one/*", "two/*"],',
      '      "@exact": ["exact/**"]',
      '    },',
      '  },',
      '}',
      '// trailing comment',
    ].join('\n'),
  );
  assert.deepEqual(wildcard, [
    {
      prefix: '@/',
      suffix: '/suffix',
      wildcard: true,
      targets: ['src/kept/one/*', 'src/kept/two/*'],
    },
    {
      prefix: '@exact',
      suffix: '',
      wildcard: false,
      targets: ['src/kept/exact/**'],
    },
  ]);

  const escaped = parseTsconfigAliases(
    '{"compilerOptions":{"baseUrl":"a\\"//b","paths":{"x":["src/x.ts"]}}}',
  );
  assert.equal(escaped[0]?.targets[0], 'a"/b/src/x.ts');

  assert.deepEqual(
    parseTsconfigAliases(
      '{"compilerOptions":{"baseUrl":42,"paths":{"x":["x.ts"]}}}',
    ),
    [{ prefix: 'x', suffix: '', wildcard: false, targets: ['x.ts'] }],
  );
  assert.throws(
    () => parseTsconfigAliases('{"compilerOptions": /* trailing'),
    /invalid tsconfig/,
  );
});
