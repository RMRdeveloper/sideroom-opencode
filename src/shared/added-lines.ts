const MAX_LCS_CELLS = 250_000;

export interface AddedLine {
  readonly line: number;
  readonly text: string;
}

export function addedLinesWithPositions(
  previous: string | undefined,
  next: string,
): AddedLine[] {
  const nextLines = splitLines(next);
  if (previous === undefined) {
    return nonBlankLines(nextLines);
  }

  const previousLines = splitLines(previous);
  const previousKeys = previousLines.map((line) => line.trim());
  const nextKeys = nextLines.map((line) => line.trim());

  let prefix = 0;
  const maxPrefix = Math.min(previousKeys.length, nextKeys.length);
  while (prefix < maxPrefix && previousKeys[prefix] === nextKeys[prefix]) {
    prefix += 1;
  }

  let previousEnd = previousKeys.length - 1;
  let nextEnd = nextKeys.length - 1;
  while (
    previousEnd >= prefix &&
    nextEnd >= prefix &&
    previousKeys[previousEnd] === nextKeys[nextEnd]
  ) {
    previousEnd -= 1;
    nextEnd -= 1;
  }

  const previousMid = previousKeys.slice(prefix, previousEnd + 1);
  const nextMid = nextKeys.slice(prefix, nextEnd + 1);
  const matchedMid =
    previousMid.length * nextMid.length <= MAX_LCS_CELLS
      ? lcsMatchedNextIndices(previousMid, nextMid)
      : multisetMatchedNextIndices(previousMid, nextMid);

  const availableAdditions = additionCounts(previousMid, nextMid);
  const added: AddedLine[] = [];

  for (let offset = 0; offset < nextMid.length; offset += 1) {
    if (matchedMid.has(offset)) {
      continue;
    }
    const index = prefix + offset;
    const text = nextLines[index] ?? '';
    const key = nextKeys[index] ?? '';
    if (key.length === 0) {
      continue;
    }
    const count = availableAdditions.get(key) ?? 0;
    if (count === 0) {
      continue;
    }
    availableAdditions.set(key, count - 1);
    added.push({ line: index + 1, text });
  }

  return added;
}

export function addedLinesMissingFrom(
  previous: string | undefined,
  next: string,
): readonly string[] {
  const remaining = countLineKeys(previous === undefined ? [] : splitLines(previous).map((line) => line.trim()));
  const added: string[] = [];

  for (const line of splitLines(next)) {
    const key = line.trim();
    if (key.length === 0) {
      continue;
    }
    const available = remaining.get(key) ?? 0;
    if (available > 0) {
      remaining.set(key, available - 1);
      continue;
    }
    added.push(line);
  }

  return added;
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function nonBlankLines(lines: readonly string[]): AddedLine[] {
  const added: AddedLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index] ?? '';
    if (text.trim().length === 0) {
      continue;
    }
    added.push({ line: index + 1, text });
  }
  return added;
}

function lcsMatchedNextIndices(
  previousKeys: readonly string[],
  nextKeys: readonly string[],
): Set<number> {
  const rows = previousKeys.length;
  const cols = nextKeys.length;
  const width = cols + 1;
  const table = new Uint32Array((rows + 1) * width);

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      const cell = row * width + col;
      if (previousKeys[row] === nextKeys[col]) {
        table[cell] = (table[(row + 1) * width + (col + 1)] ?? 0) + 1;
      } else {
        const down = table[(row + 1) * width + col] ?? 0;
        const right = table[row * width + (col + 1)] ?? 0;
        table[cell] = down >= right ? down : right;
      }
    }
  }

  const matched = new Set<number>();
  let row = 0;
  let col = 0;
  while (row < rows && col < cols) {
    if (previousKeys[row] === nextKeys[col]) {
      matched.add(col);
      row += 1;
      col += 1;
    } else if (
      (table[(row + 1) * width + col] ?? 0) >=
      (table[row * width + (col + 1)] ?? 0)
    ) {
      row += 1;
    } else {
      col += 1;
    }
  }
  return matched;
}

function multisetMatchedNextIndices(
  previousKeys: readonly string[],
  nextKeys: readonly string[],
): Set<number> {
  const counts = countLineKeys(previousKeys);
  const matched = new Set<number>();
  for (let index = 0; index < nextKeys.length; index += 1) {
    const key = nextKeys[index] ?? '';
    const remaining = counts.get(key) ?? 0;
    if (remaining > 0) {
      counts.set(key, remaining - 1);
      matched.add(index);
    }
  }
  return matched;
}

function additionCounts(
  previousKeys: readonly string[],
  nextKeys: readonly string[],
): Map<string, number> {
  const previousCounts = countLineKeys(previousKeys);
  const nextCounts = countLineKeys(nextKeys);
  const additions = new Map<string, number>();

  for (const [key, nextCount] of nextCounts) {
    const previousCount = previousCounts.get(key) ?? 0;
    additions.set(key, Math.max(nextCount - previousCount, 0));
  }
  return additions;
}

function countLineKeys(keys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) {
    if (key.length === 0) {
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
