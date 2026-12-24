import type { AddedLine } from '../../shared/added-lines.ts';

const LINE_FEED = 10;
const TAB_WIDTH = 4;
const WORD_CHARACTER = /[A-Za-z0-9_$]/;
const WHITESPACE = /\s/;

export function indentationWidth(line: string): number {
  let width = 0;
  for (const character of line) {
    if (character === ' ') {
      width += 1;
    } else if (character === '\t') {
      width += TAB_WIDTH;
    } else {
      break;
    }
  }
  return width;
}

function lineNumberAt(code: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, code.length);
  for (let index = 0; index < limit; index += 1) {
    if (code.charCodeAt(index) === LINE_FEED) {
      line += 1;
    }
  }
  return line;
}

export function addedLineInSpan(
  code: string,
  addedLineNumbers: ReadonlySet<number>,
  start: number,
  end: number,
): number | undefined {
  const startLine = lineNumberAt(code, start);
  const endLine = lineNumberAt(code, Math.max(start, end - 1));
  for (let line = startLine; line <= endLine; line += 1) {
    if (addedLineNumbers.has(line)) {
      return line;
    }
  }
  return undefined;
}

export function closingParenthesisOffset(
  code: string,
  openingOffset: number,
): number | undefined {
  let depth = 0;
  for (let index = openingOffset; index < code.length; index += 1) {
    const character = code[index];
    if (character === '(') {
      depth += 1;
      continue;
    }
    if (character !== ')') {
      continue;
    }
    depth -= 1;
    if (depth === 0) {
      return index;
    }
  }
  return undefined;
}

export function nextCodeOffset(
  code: string,
  offset: number,
): number | undefined {
  for (let index = offset; index < code.length; index += 1) {
    const character = code[index] ?? '';
    if (!WHITESPACE.test(character)) {
      return index;
    }
  }
  return undefined;
}

export function startsWithWord(
  code: string,
  offset: number,
  word: string,
): boolean {
  if (!code.startsWith(word, offset)) {
    return false;
  }
  const following = code[offset + word.length] ?? '';
  return following.length === 0 || !WORD_CHARACTER.test(following);
}

export function lineForOffset(
  joined: string,
  lines: readonly AddedLine[],
  offset: number,
): number {
  let lineIndex = 0;
  for (let index = 0; index < offset; index += 1) {
    if (joined.charCodeAt(index) === LINE_FEED) {
      lineIndex += 1;
    }
  }
  return lines[lineIndex]?.line ?? lines.at(-1)?.line ?? 0;
}
