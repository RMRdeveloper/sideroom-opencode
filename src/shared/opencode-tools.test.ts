import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendTextToToolResult,
  extractMutationOperations,
  extractReadOperation,
  extractTextFromToolResult,
  isFileMutationTool,
} from './opencode-tools.ts';

describe('opencode-tools', () => {
  it('recognizes write, edit, and patch as file mutation tools', () => {
    assert.equal(isFileMutationTool('write'), true);
    assert.equal(isFileMutationTool('edit'), true);
    assert.equal(isFileMutationTool('patch'), true);
    assert.equal(isFileMutationTool('read'), false);
    assert.equal(isFileMutationTool('shell'), false);
  });

  it('extracts write operations from path or filePath fields', () => {
    const byPath = extractMutationOperations('write', {
      path: 'src/a.ts',
      content: 'export const x = 1;\n',
    });
    assert.deepEqual(byPath, [
      {
        kind: 'write',
        path: 'src/a.ts',
        content: 'export const x = 1;\n',
      },
    ]);

    const byFilePath = extractMutationOperations('write', {
      filePath: 'src/b.ts',
      content: 'export const y = 2;\n',
    });
    assert.deepEqual(byFilePath, [
      {
        kind: 'write',
        path: 'src/b.ts',
        content: 'export const y = 2;\n',
      },
    ]);
  });

  it('extracts single-replacement and multi-edit operations from edit', () => {
    const single = extractMutationOperations('edit', {
      filePath: 'src/app.ts',
      oldString: 'const a = 1;',
      newString: 'const a = 2;',
    });
    assert.deepEqual(single, [
      {
        kind: 'edit',
        path: 'src/app.ts',
        edits: [{ oldText: 'const a = 1;', newText: 'const a = 2;' }],
        replaceAll: false,
      },
    ]);

    const multi = extractMutationOperations('edit', {
      path: 'src/app.ts',
      edits: [
        { oldText: 'foo', newText: 'bar' },
        { oldString: 'baz', newString: 'qux' },
      ],
    });
    assert.deepEqual(multi, [
      {
        kind: 'edit',
        path: 'src/app.ts',
        edits: [
          { oldText: 'foo', newText: 'bar' },
          { oldText: 'baz', newText: 'qux' },
        ],
        replaceAll: false,
      },
    ]);
  });

  it('extracts add, update, and delete file operations from patch tool input', () => {
    const patchText = [
      '*** Begin Patch',
      '*** Add File: src/created.ts',
      '+export const created = true;',
      '*** Update File: src/existing.ts',
      '@@',
      ' const keep = 1;',
      '-const oldVal = 2;',
      '+if (keep) return 3;',
      '*** Delete File: src/removed.ts',
      '*** End Patch',
    ].join('\n');

    const ops = extractMutationOperations('patch', { patchText });
    assert.equal(ops.length, 3);
    assert.deepEqual(ops[0], {
      kind: 'write',
      path: 'src/created.ts',
      content: 'export const created = true;',
    });
    assert.deepEqual(ops[1], {
      kind: 'patch',
      path: 'src/existing.ts',
      addedLines: ['if (keep) return 3;'],
      hunks: [
        {
          oldLines: ['const keep = 1;', 'const oldVal = 2;'],
          newLines: ['const keep = 1;', 'if (keep) return 3;'],
        },
      ],
    });
    assert.deepEqual(ops[2], {
      kind: 'delete',
      path: 'src/removed.ts',
    });
  });

  it('extracts full vs partial read operations from read tool input', () => {
    assert.deepEqual(extractReadOperation('read', { filePath: '/abs/guide.md' }), {
      path: '/abs/guide.md',
      partial: false,
    });
    assert.deepEqual(
      extractReadOperation('read', { path: '/abs/guide.md', offset: 10 }),
      {
        path: '/abs/guide.md',
        partial: true,
      },
    );
    assert.deepEqual(
      extractReadOperation('read', { file_path: '/abs/guide.md', limit: 50 }),
      {
        path: '/abs/guide.md',
        partial: true,
      },
    );
    assert.equal(extractReadOperation('write', { path: '/abs/a.ts' }), undefined);
  });

  it('extracts and appends text cleanly on OpenCode v2 Tool.Result', () => {
    const stringResult = { content: 'Saved src/a.ts' };
    assert.equal(extractTextFromToolResult(stringResult), 'Saved src/a.ts');
    assert.deepEqual(appendTextToToolResult(stringResult, 'Warning: debug'), {
      content: 'Saved src/a.ts\nWarning: debug',
    });

    const arrayResult = {
      content: [{ type: 'text' as const, text: 'Edited src/a.ts' }],
    };
    assert.equal(extractTextFromToolResult(arrayResult), 'Edited src/a.ts');
    assert.deepEqual(appendTextToToolResult(arrayResult, 'Warning: debug'), {
      content: [
        { type: 'text', text: 'Edited src/a.ts' },
        { type: 'text', text: 'Warning: debug' },
      ],
    });
  });
});
