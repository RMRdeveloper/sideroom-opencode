import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addedLinesMissingFrom,
  addedLinesWithPositions,
} from './added-lines.ts';

test('treats every non-blank line as new without a previous file', () => {
  assert.deepEqual(addedLinesWithPositions(undefined, 'a\n\nb\n'), [
    { line: 1, text: 'a' },
    { line: 3, text: 'b' },
  ]);
});

test('reports only the lines that are new against the previous file', () => {
  const lines = addedLinesWithPositions('same\nold\n', 'same\nnew\n');
  assert.deepEqual(lines, [{ line: 2, text: 'new' }]);
});

test('consumes a duplicate previous line once', () => {
  const lines = addedLinesWithPositions(
    'const a = 1;\n',
    'const a = 1;\nconst a = 1;\n',
  );
  assert.deepEqual(lines, [{ line: 2, text: 'const a = 1;' }]);
});

test('ignores moved and reindented lines', () => {
  const lines = addedLinesWithPositions(
    'first();\nsecond();\n',
    '  second();\nfirst();\n',
  );
  assert.deepEqual(lines, []);
});

test('reports inserted lines at their new positions', () => {
  const lines = addedLinesWithPositions(
    'first();\nlast();\n',
    'first();\ninserted();\nlast();\n',
  );
  assert.deepEqual(lines, [{ line: 2, text: 'inserted();' }]);
});

test('normalizes CRLF line endings', () => {
  assert.deepEqual(
    addedLinesWithPositions('first();\r\n', 'first();\r\nsecond();\r\n'),
    [{ line: 2, text: 'second();' }],
  );
});

test('falls back to counting when the diff is too large for the LCS table', () => {
  const previous = Array.from(
    { length: 600 },
    (_unused, index) => `const before${String(index)} = ${String(index)};`,
  ).join('\n');
  const next = Array.from(
    { length: 600 },
    (_unused, index) => `const after${String(index)} = ${String(index)};`,
  ).join('\n');

  const lines = addedLinesWithPositions(previous, next);

  assert.equal(lines.length, 600);
  assert.deepEqual(lines[0], { line: 1, text: 'const after0 = 0;' });
  assert.deepEqual(lines[599], { line: 600, text: 'const after599 = 599;' });
});

test('reports the lines missing from the previous content', () => {
  assert.deepEqual(addedLinesMissingFrom('keep\nold\n', 'keep\nnew\n'), ['new']);
});

test('skips blank lines when reporting missing lines', () => {
  assert.deepEqual(addedLinesMissingFrom('keep\n', 'keep\n\n  \nnew\n'), [
    'new',
  ]);
});

test('reports an extra copy of a repeated line once', () => {
  assert.deepEqual(addedLinesMissingFrom('a\n', 'a\na\n'), ['a']);
});

test('treats every non-blank line as missing without previous content', () => {
  assert.deepEqual(addedLinesMissingFrom(undefined, 'a\n\nb\n'), ['a', 'b']);
});

test('compares CRLF content by its trimmed lines', () => {
  assert.deepEqual(addedLinesMissingFrom('a\r\n', 'a\r\nb\r\n'), ['b']);
});

test('handles empty, blank, and indentation-trimmed inputs', () => {
  assert.deepEqual(addedLinesWithPositions(undefined, ''), []);
  assert.deepEqual(addedLinesWithPositions(undefined, '\n  \n'), []);
  assert.deepEqual(addedLinesWithPositions(undefined, ' a \n\t\n b'), [
    { line: 1, text: ' a ' },
    { line: 3, text: ' b' },
  ]);
  assert.deepEqual(addedLinesWithPositions('', ''), []);
  assert.deepEqual(addedLinesWithPositions('a', ''), []);
  assert.deepEqual(addedLinesWithPositions('a', 'a'), []);
  assert.deepEqual(addedLinesWithPositions('a', 'a\n\n'), []);
  assert.deepEqual(addedLinesWithPositions('a', 'a\nx'), [
    { line: 2, text: 'x' },
  ]);
  assert.deepEqual(addedLinesMissingFrom('', ''), []);
  assert.deepEqual(addedLinesMissingFrom(undefined, '\n \n'), []);
  assert.deepEqual(addedLinesMissingFrom('  a  \n', 'a\n  b  \n'), ['  b  ']);
  assert.deepEqual(addedLinesMissingFrom('a\nb\n', 'b\na\n'), []);
});

test('computes LCS differences across middle edits and suffix matches', () => {
  assert.deepEqual(
    addedLinesWithPositions(
      'a\nb\nc\nd\ne',
      'a\nx\nc\ny\ne',
    ),
    [
      { line: 2, text: 'x' },
      { line: 4, text: 'y' },
    ],
  );
  assert.deepEqual(
    addedLinesWithPositions('a\nb\nc', 'a\nx\nb\nc\ny'),
    [
      { line: 2, text: 'x' },
      { line: 5, text: 'y' },
    ],
  );
  assert.deepEqual(
    addedLinesWithPositions('a\nb\nc', 'c\na\nb'),
    [],
  );
  assert.deepEqual(
    addedLinesWithPositions('a\nb\nc', 'a\nc\nb\nc'),
    [{ line: 2, text: 'c' }],
  );
  assert.deepEqual(
    addedLinesWithPositions('x\na\nb\na\ny', 'x\na\na\nb\na\ny'),
    [{ line: 3, text: 'a' }],
  );
});

test('switches between LCS and multiset matching around the table limit', () => {
  const blockPrevious = (blocks: number): string =>
    Array.from({ length: blocks }, () => 'a\nb\na').join('\n');
  const blockNext = (blocks: number): string =>
    Array.from({ length: blocks }, () => 'a\na\nb\na').join('\n');
  const exactPrevious = [
    blockPrevious(125),
    ...Array.from({ length: 125 }, () => 'z'),
  ].join('\n');
  const exactNext = blockNext(125);
  const exact = addedLinesWithPositions(exactPrevious, exactNext);
  assert.equal(exact.length, 125);
  assert.deepEqual(exact[0], { line: 2, text: 'a' });
  assert.deepEqual(exact[1], { line: 6, text: 'a' });

  const large = addedLinesWithPositions(
    blockPrevious(150),
    blockNext(150),
  );
  assert.equal(large.length, 150);
  assert.deepEqual(large[0], { line: 397, text: 'a' });
  assert.deepEqual(large[1], { line: 398, text: 'a' });

  const reused = addedLinesWithPositions(
    Array.from({ length: 500 }, () => 'a').join('\n'),
    Array.from({ length: 500 }, () => 'a').join('\n'),
  );
  assert.deepEqual(reused, []);
});
