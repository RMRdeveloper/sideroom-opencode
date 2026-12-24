import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addedLineInSpan,
  closingParenthesisOffset,
  indentationWidth,
  lineForOffset,
  nextCodeOffset,
  startsWithWord,
} from './offsets.ts';

describe('rules offset helpers', () => {
  it('measures indentation with spaces and tabs until the first other character', () => {
    assert.equal(indentationWidth(''), 0);
    assert.equal(indentationWidth('   value'), 3);
    assert.equal(indentationWidth('\t x'), 5);
    assert.equal(indentationWidth(' \t\tx'), 9);
    assert.equal(indentationWidth('  '), 2);
    assert.equal(indentationWidth('value   '), 0);
    assert.equal(indentationWidth('\t'), 4);
  });

  it('finds the first added line intersecting a code span', () => {
    const code = 'line1\nline2\nline3';
    assert.equal(addedLineInSpan(code, new Set([2]), 0, 16), 2);
    assert.equal(addedLineInSpan(code, new Set([1]), 6, 11), undefined);
    assert.equal(addedLineInSpan(code, new Set([2]), 6, 11), 2);
    assert.equal(addedLineInSpan(code, new Set([1]), 0, 7), 1);
    assert.equal(addedLineInSpan(code, new Set([2]), 0, 7), 2);
    assert.equal(addedLineInSpan(code, new Set([3]), 0, 7), undefined);
    assert.equal(addedLineInSpan(code, new Set(), 0, 16), undefined);
    assert.equal(addedLineInSpan('', new Set([2]), 0, 0), undefined);
    assert.equal(addedLineInSpan('', new Set([1]), 0, 0), 1);
    assert.equal(addedLineInSpan(code, new Set([4]), 0, 100), undefined);
  });

  it('finds matching closing parentheses with nesting and missing closures', () => {
    const first = 'if (a) run();';
    assert.equal(
      closingParenthesisOffset(first, first.indexOf('(')),
      first.indexOf(')'),
    );
    const nested = 'if ((a) && (b)) run();';
    assert.equal(closingParenthesisOffset(nested, nested.indexOf('(')), 14);
    assert.equal(
      closingParenthesisOffset(nested, nested.indexOf('(b')),
      nested.indexOf('))'),
    );
    const sequential = 'f(a) g(b)';
    assert.equal(closingParenthesisOffset(sequential, 1), 3);
    assert.equal(closingParenthesisOffset(sequential, 6), 8);
    assert.equal(closingParenthesisOffset('f(a', 1), undefined);
    assert.equal(closingParenthesisOffset('abc', 0), undefined);
    assert.equal(closingParenthesisOffset('f((a)', 1), undefined);
  });

  it('skips whitespace to the next code offset', () => {
    const code = '  \n\t value';
    assert.equal(nextCodeOffset(code, 0), 5);
    assert.equal(nextCodeOffset(code, 5), 5);
    assert.equal(nextCodeOffset('   ', 0), undefined);
    assert.equal(nextCodeOffset('', 0), undefined);
    assert.equal(nextCodeOffset('a', 5), undefined);
    assert.equal(nextCodeOffset('a\r\n b', 1), 4);
  });

  it('checks whole-word matches at an offset', () => {
    assert.equal(startsWithWord('if', 0, 'if'), true);
    assert.equal(startsWithWord('if (', 0, 'if'), true);
    assert.equal(startsWithWord('if(', 0, 'if'), true);
    assert.equal(startsWithWord('if else', 3, 'else'), true);
    assert.equal(startsWithWord('if_x', 0, 'if'), false);
    assert.equal(startsWithWord('if9', 0, 'if'), false);
    assert.equal(startsWithWord('if$', 0, 'if'), false);
    assert.equal(startsWithWord('self', 0, 'if'), false);
    assert.equal(startsWithWord('if', 2, 'if'), false);
    assert.equal(startsWithWord('else if', 5, 'if'), true);
    assert.equal(startsWithWord('else if_', 5, 'if'), false);
  });

  it('maps offsets to the added line number with fallbacks', () => {
    const lines = [
      { line: 10, text: 'first' },
      { line: 20, text: 'second' },
    ];
    const joined = 'first\nsecond';
    assert.equal(lineForOffset(joined, lines, 0), 10);
    assert.equal(lineForOffset(joined, lines, 1), 10);
    assert.equal(lineForOffset(joined, lines, 5), 10);
    assert.equal(lineForOffset(joined, lines, 6), 20);
    assert.equal(lineForOffset(joined, lines, joined.length), 20);
    assert.equal(lineForOffset('a\nb\nc', lines, 4), 20);
    assert.equal(lineForOffset('', lines, 0), 10);
    assert.equal(lineForOffset('a\nb', [], 2), 0);
    assert.equal(lineForOffset('a\nb', [], 0), 0);
  });
});
