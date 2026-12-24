import assert from 'node:assert/strict';
import test from 'node:test';
import { languageForPath } from '../../shared/language.ts';
import { evaluateAddedLines } from './checks.ts';
import { addedLinesWithPositions } from '../../shared/added-lines.ts';
import {
  formatBlockReason,
  formatWarnings,
  type RuleViolation,
} from './model.ts';

function evaluate(path: string, previous: string | undefined, next: string) {
  return evaluateAddedLines(
    languageForPath(path),
    addedLinesWithPositions(previous, next),
  );
}

function ruleIds(violations: readonly RuleViolation[]): string[] {
  return violations.map((violation) => violation.ruleId);
}

test('recognizes mts, cts, and pyi paths', () => {
  assert.equal(languageForPath('src/config.mts'), 'typescript');
  assert.equal(languageForPath('src/config.cts'), 'typescript');
  assert.equal(languageForPath('src/types.pyi'), 'python');
});

test('flags a braceless conditional as blocking', () => {
  const violations = evaluate(
    'src/user.ts',
    undefined,
    'if (!user) return 0;\n',
  );
  assert.deepEqual(ruleIds(violations), ['braced-conditionals']);
  assert.equal(violations[0]?.severity, 'block');
});

test('accepts a braced conditional', () => {
  const violations = evaluate(
    'src/user.ts',
    undefined,
    'if (!user) {\n  return 0;\n}\n',
  );
  assert.deepEqual(violations, []);
});

test('flags a braceless conditional whose body starts on the next line', () => {
  const violations = evaluate(
    'src/user.ts',
    undefined,
    'if' + ' (isReady(user))\n  return 0;\n',
  );
  assert.deepEqual(ruleIds(violations), ['braced-conditionals']);
});

test('ignores conditional-looking text inside strings and comments', () => {
  const conditionalText = 'if' + ' (ready) return 0';
  const catchText = 'cat' + 'ch (error) {}';
  const commentText = `/* ${conditionalText} */`;
  const violations = evaluate(
    'src/user.ts',
    undefined,
    [
      `const message = "${conditionalText}";`,
      `const template = \`${catchText}\`;`,
      commentText,
    ].join('\n'),
  );
  assert.deepEqual(violations, []);
});

test('flags a one-line suite in Python', () => {
  const violations = evaluate('app/service.py', undefined, 'if x: return 0\n');
  assert.deepEqual(ruleIds(violations), ['braced-conditionals']);
});

test('does not flag a Python signature with annotations', () => {
  const violations = evaluate(
    'app/service.py',
    undefined,
    'def run(user: User) -> int:\n',
  );
  assert.deepEqual(violations, []);
});

test('flags an empty catch block as swallowing an error', () => {
  const violations = evaluate(
    'src/load.ts',
    undefined,
    'try {\n  run();\n} catch (error) {}\n',
  );
  assert.equal(
    violations.some((item) => item.ruleId === 'explicit-error-handling'),
    true,
  );
});

test('flags catch blocks split across lines', () => {
  const violations = evaluate(
    'src/load.ts',
    undefined,
    'try {\n  run();\n} catch (error) {\n}\n',
  );
  assert.equal(
    violations.some((item) => item.ruleId === 'explicit-error-handling'),
    true,
  );
});

test('accepts a catch that rethrows with context', () => {
  const violations = evaluate(
    'src/load.ts',
    undefined,
    'try {\n  run();\n} catch (error) {\n  throw new Error("failed", { cause: error });\n}\n',
  );
  assert.deepEqual(violations, []);
});

test('flags except pass in Python', () => {
  const violations = evaluate(
    'app/service.py',
    undefined,
    'try:\n    run()\nexcept Exception: pass\n',
  );
  assert.equal(
    violations.some((item) => item.ruleId === 'explicit-error-handling'),
    true,
  );
});

test('notes generic identifier names without blocking', () => {
  const violations = evaluate('src/user.ts', undefined, 'const temp = 1;\n');
  assert.deepEqual(ruleIds(violations), ['clear-names']);
  assert.equal(violations[0]?.severity, 'hint');
});

test('keeps result and data as ordinary names', () => {
  assert.deepEqual(
    ruleIds(evaluate('src/user.ts', undefined, 'const result = 1;\nconst data = 2;\n')),
    [],
  );
});

test('notes a banned function parameter', () => {
  const violations = evaluate(
    'src/user.ts',
    undefined,
    'function process(temp) {\n  return temp;\n}\n',
  );
  assert.equal(
    violations.some((item) => item.ruleId === 'clear-names'),
    true,
  );
});

test('flags a focused test only inside a test file', () => {
  const focused = [
    'it.only("works", fn);\n',
    'test.only("works", fn);\n',
    'describe.only("group", fn);\n',
    'fit("works", fn);\n',
    'fdescribe("group", fn);\n',
  ];
  for (const line of focused) {
    const violations = evaluateAddedLines(
      languageForPath('src/a.test.ts'),
      addedLinesWithPositions(undefined, line),
      { testFile: true },
    );
    assert.deepEqual(ruleIds(violations), ['focused-tests'], line);
    assert.equal(violations[0]?.severity, 'warn');
  }

  assert.deepEqual(
    ruleIds(
      evaluateAddedLines(
        languageForPath('src/a.ts'),
        addedLinesWithPositions(undefined, 'it.only("works", fn);\n'),
        { testFile: false },
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateAddedLines(
        languageForPath('src/a.test.ts'),
        addedLinesWithPositions(undefined, 'element.fit(viewport);\n'),
        { testFile: true },
      ),
    ),
    [],
  );
});

test('warns about TODO comments and commented-out code', () => {
  assert.equal(
    ruleIds(evaluate('src/a.ts', undefined, '// TODO: fix\n')).includes(
      'comments',
    ),
    true,
  );
  assert.equal(
    ruleIds(evaluate('src/a.ts', undefined, '// if (ready) {\n')).includes(
      'comments',
    ),
    true,
  );
});

test('warns about debug artifacts', () => {
  assert.equal(
    ruleIds(evaluate('src/a.ts', undefined, "console.log('x');\n")).includes(
      'debug-artifacts',
    ),
    true,
  );
});

test('formatBlockReason lists each violation', () => {
  const reason = formatBlockReason('src/a.ts', [
    {
      ruleId: 'braced-conditionals',
      severity: 'block',
      message: '[braced-conditionals] Wrap the conditional body in braces.',
      line: 1,
    },
  ]);
  assert.match(reason, /Blocked src\/a\.ts/);
  assert.match(reason, /braced-conditionals/);
  assert.match(reason, /Fix them and save again\./);
});

test('formatWarnings names the file and keeps each finding', () => {
  const warnings = formatWarnings('src/a.ts', [
    {
      ruleId: 'debug-artifacts',
      severity: 'warn',
      message: '[debug-artifacts] Remove the debug output before finishing.',
      line: 1,
    },
  ]);
  assert.match(warnings, /^Sideroom rules found these in src\/a\.ts:/);
  assert.match(warnings, /Remove the debug output/);
});
