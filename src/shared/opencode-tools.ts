import type { Tool } from '@opencode/schema/tool';

export const MUTATION_TOOLS = new Set(['write', 'edit', 'patch', 'apply_patch']);
export const READ_TOOL = 'read';

export interface TextEdit {
  readonly oldText: string;
  readonly newText: string;
}

export interface PatchHunk {
  readonly oldLines: readonly string[];
  readonly newLines: readonly string[];
}

export type MutationOperation =
  | {
    readonly kind: 'write';
    readonly path: string;
    readonly content: string;
  }
  | {
    readonly kind: 'edit';
    readonly path: string;
    readonly edits: readonly TextEdit[];
    readonly replaceAll: boolean;
  }
  | {
    readonly kind: 'patch';
    readonly path: string;
    readonly sourcePath?: string;
    readonly addedLines: readonly string[];
    readonly hunks: readonly PatchHunk[];
  }
  | {
    readonly kind: 'delete';
    readonly path: string;
  };

export interface ReadOperation {
  readonly path: string;
  readonly partial: boolean;
}

export function isFileMutationTool(toolName: string): boolean {
  return MUTATION_TOOLS.has(toolName);
}

export function extractMutationOperations(
  toolName: string,
  input: unknown,
): readonly MutationOperation[] {
  if (!isRecord(input)) {
    return [];
  }
  if (toolName === 'write') {
    return extractWriteOperations(input);
  }
  if (toolName === 'edit') {
    return extractEditOperations(input);
  }
  if (toolName === 'patch' || toolName === 'apply_patch') {
    return extractPatchOperations(input);
  }
  return [];
}

export function extractReadOperation(
  toolName: string,
  input: unknown,
): ReadOperation | undefined {
  if (toolName !== READ_TOOL || !isRecord(input)) {
    return undefined;
  }
  const path = readPathField(input);
  if (path === undefined) {
    return undefined;
  }
  const hasOffset =
    typeof input.offset === 'number' || typeof input.startLine === 'number';
  const hasLimit =
    typeof input.limit === 'number' || typeof input.endLine === 'number';
  return {
    path,
    partial: hasOffset || hasLimit,
  };
}

export function extractTextFromToolResult(result: Tool.Result): string {
  if (typeof result.content === 'string') {
    return result.content;
  }
  if (Array.isArray(result.content)) {
    return result.content
      .filter((part): part is Tool.TextContent => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
  }
  if (typeof result.output === 'string') {
    return result.output;
  }
  return '';
}

export function appendTextToToolResult(
  result: Tool.Result,
  extraText: string,
): Tool.Result {
  if (extraText.length === 0) {
    return result;
  }
  if (typeof result.content === 'string') {
    const separator = result.content.length > 0 ? '\n' : '';
    return {
      ...result,
      content: `${result.content}${separator}${extraText}`,
    };
  }
  if (Array.isArray(result.content)) {
    return {
      ...result,
      content: [...result.content, { type: 'text', text: extraText }],
    };
  }
  return {
    ...result,
    content: extraText,
  };
}

export function applyPatchHunks(
  previous: string,
  hunks: readonly PatchHunk[],
): string | undefined {
  const lines = previous.split(/\r?\n/);
  let searchFrom = 0;
  for (const hunk of hunks) {
    const matchIndex = findSubsequence(lines, hunk.oldLines, searchFrom);
    if (matchIndex < 0) {
      return undefined;
    }
    lines.splice(matchIndex, hunk.oldLines.length, ...hunk.newLines);
    searchFrom = matchIndex + hunk.newLines.length;
  }
  return lines.join('\n');
}

function findSubsequence(
  haystack: readonly string[],
  needle: readonly string[],
  fromIndex: number,
): number {
  if (needle.length === 0) {
    return fromIndex;
  }
  const limit = haystack.length - needle.length;
  for (let index = fromIndex; index <= limit; index += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return index;
    }
  }
  return -1;
}

function extractWriteOperations(
  input: Record<string, unknown>,
): readonly MutationOperation[] {
  const path = readPathField(input);
  const content =
    typeof input.content === 'string'
      ? input.content
      : typeof input.text === 'string'
        ? input.text
        : undefined;
  if (path === undefined || content === undefined) {
    return [];
  }
  return [{ kind: 'write', path, content }];
}

function extractEditOperations(
  input: Record<string, unknown>,
): readonly MutationOperation[] {
  const path = readPathField(input);
  if (path === undefined) {
    return [];
  }
  const replaceAll = input.replaceAll === true || input.replace_all === true;

  if (Array.isArray(input.edits)) {
    const edits: TextEdit[] = [];
    for (const rawEdit of input.edits) {
      const parsed = readTextEdit(rawEdit);
      if (parsed !== undefined) {
        edits.push(parsed);
      }
    }
    if (edits.length === 0) {
      return [];
    }
    return [{ kind: 'edit', path, edits, replaceAll }];
  }

  const single = readTextEdit(input);
  if (single === undefined) {
    return [];
  }
  return [{ kind: 'edit', path, edits: [single], replaceAll }];
}

function readTextEdit(value: unknown): TextEdit | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const oldText =
    typeof value.oldText === 'string'
      ? value.oldText
      : typeof value.oldString === 'string'
        ? value.oldString
        : typeof value.old_string === 'string'
          ? value.old_string
          : undefined;
  const newText =
    typeof value.newText === 'string'
      ? value.newText
      : typeof value.newString === 'string'
        ? value.newString
        : typeof value.new_string === 'string'
          ? value.new_string
          : undefined;
  if (oldText === undefined || newText === undefined) {
    return undefined;
  }
  return { oldText, newText };
}

function extractPatchOperations(
  input: Record<string, unknown>,
): readonly MutationOperation[] {
  const rawPatch =
    typeof input.patchText === 'string'
      ? input.patchText
      : typeof input.patch === 'string'
        ? input.patch
        : typeof input.text === 'string'
          ? input.text
          : undefined;
  if (rawPatch === undefined) {
    return [];
  }
  return parseOpenCodePatch(rawPatch);
}

function parseOpenCodePatch(rawPatch: string): readonly MutationOperation[] {
  const lines = rawPatch.split(/\r?\n/);
  const operations: MutationOperation[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.startsWith('*** Add File: ')) {
      const path = stripPatchQuotes(line.slice('*** Add File: '.length));
      index += 1;
      const added: string[] = [];
      while (index < lines.length && !isPatchHeader(lines[index] ?? '')) {
        const current = lines[index] ?? '';
        if (current.startsWith('+')) {
          added.push(current.slice(1));
        }
        index += 1;
      }
      if (path.length > 0) {
        operations.push({ kind: 'write', path, content: added.join('\n') });
      }
      continue;
    }

    if (line.startsWith('*** Delete File: ')) {
      const path = stripPatchQuotes(line.slice('*** Delete File: '.length));
      if (path.length > 0) {
        operations.push({ kind: 'delete', path });
      }
      index += 1;
      continue;
    }

    if (line.startsWith('*** Update File: ')) {
      const originalPath = stripPatchQuotes(
        line.slice('*** Update File: '.length),
      );
      let path = originalPath;
      let sourcePath: string | undefined;
      index += 1;
      const moveLine = lines[index] ?? '';
      if (moveLine.startsWith('*** Move to: ')) {
        const movedPath = stripPatchQuotes(
          moveLine.slice('*** Move to: '.length),
        );
        if (movedPath.length > 0 && movedPath !== originalPath) {
          sourcePath = originalPath;
          path = movedPath;
        }
        index += 1;
      }
      const addedLines: string[] = [];
      const hunks: PatchHunk[] = [];
      let oldLines: string[] = [];
      let newLines: string[] = [];
      let inHunk = false;

      const flushHunk = () => {
        if (inHunk && (oldLines.length > 0 || newLines.length > 0)) {
          hunks.push({ oldLines, newLines });
        }
        oldLines = [];
        newLines = [];
      };

      while (index < lines.length && !isPatchHeader(lines[index] ?? '')) {
        const current = lines[index] ?? '';
        if (current.startsWith('@@')) {
          flushHunk();
          inHunk = true;
          index += 1;
          continue;
        }
        if (current === '*** End of File') {
          index += 1;
          continue;
        }
        if (!inHunk) {
          inHunk = true;
        }
        if (current.startsWith('+')) {
          const text = current.slice(1);
          addedLines.push(text);
          newLines.push(text);
        } else if (current.startsWith('-')) {
          oldLines.push(current.slice(1));
        } else if (current.startsWith(' ')) {
          const text = current.slice(1);
          oldLines.push(text);
          newLines.push(text);
        }
        index += 1;
      }
      flushHunk();
      if (path.length > 0) {
        operations.push({
          kind: 'patch',
          path,
          ...(sourcePath !== undefined && sourcePath.length > 0
            ? { sourcePath }
            : {}),
          addedLines,
          hunks,
        });
      }
      continue;
    }

    index += 1;
  }

  return operations;
}

function stripPatchQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2
    && trimmed.startsWith('"')
    && trimmed.endsWith('"')
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isPatchHeader(line: string): boolean {
  return (
    line.startsWith('*** Begin Patch') ||
    line.startsWith('*** End Patch') ||
    line.startsWith('*** Add File: ') ||
    line.startsWith('*** Update File: ') ||
    line.startsWith('*** Delete File: ')
  );
}

function readPathField(input: Record<string, unknown>): string | undefined {
  const raw =
    typeof input.path === 'string'
      ? input.path
      : typeof input.filePath === 'string'
        ? input.filePath
        : typeof input.file_path === 'string'
          ? input.file_path
          : undefined;
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
