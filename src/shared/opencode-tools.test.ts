import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendTextToToolResult,
  applyPatchHunks,
  extractMutationOperations,
  extractReadOperation,
  extractTextFromToolResult,
  isFileMutationTool,
} from './opencode-tools.ts';

describe('opencode-tools', () => {
  it('recognizes write, edit, patch, and apply_patch as file mutation tools', () => {
    assert.equal(isFileMutationTool('write'), true);
    assert.equal(isFileMutationTool('edit'), true);
    assert.equal(isFileMutationTool('patch'), true);
    assert.equal(isFileMutationTool('apply_patch'), true);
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
    assert.deepEqual(
      extractMutationOperations('apply_patch', { patchText }),
      ops,
    );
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

  it('ignores invalid operation inputs and trims aliased write paths', () => {
    for (const invalid of [undefined, null, 'x', 42, [], true]) {
      assert.deepEqual(extractMutationOperations('write', invalid), []);
      assert.deepEqual(extractMutationOperations('edit', invalid), []);
      assert.deepEqual(extractMutationOperations('patch', invalid), []);
      assert.equal(extractReadOperation('read', invalid), undefined);
    }
    assert.deepEqual(extractMutationOperations('read', { path: 'a' }), []);
    assert.deepEqual(extractMutationOperations('write', { path: '  ' }), []);
    assert.deepEqual(
      extractMutationOperations('write', { path: 'a.ts', content: 1 }),
      [],
    );
    assert.deepEqual(
      extractMutationOperations('write', {
        path: '  src/a.ts  ',
        text: '',
      }),
      [{ kind: 'write', path: 'src/a.ts', content: '' }],
    );
    assert.deepEqual(
      extractMutationOperations('write', {
        file_path: 'src/alias.ts',
        text: 'body',
      }),
      [{ kind: 'write', path: 'src/alias.ts', content: 'body' }],
    );
    assert.deepEqual(
      extractMutationOperations('write', { path: 42, content: 'x' }),
      [],
    );
  });

  it('handles edit field aliases, replace flags, and malformed edit entries', () => {
    assert.deepEqual(
      extractMutationOperations('edit', {
        path: '  src/a.ts  ',
        old_string: 'old',
        new_string: 'new',
        replace_all: true,
      }),
      [
        {
          kind: 'edit',
          path: 'src/a.ts',
          edits: [{ oldText: 'old', newText: 'new' }],
          replaceAll: true,
        },
      ],
    );
    assert.deepEqual(
      extractMutationOperations('edit', {
        file_path: 'src/b.ts',
        oldText: 'a',
        newText: 'b',
        replaceAll: true,
      }),
      [
        {
          kind: 'edit',
          path: 'src/b.ts',
          edits: [{ oldText: 'a', newText: 'b' }],
          replaceAll: true,
        },
      ],
    );
    assert.deepEqual(
      extractMutationOperations('edit', {
        path: 'src/c.ts',
        edits: [
          null,
          { oldText: 1, newText: 'x' },
          { oldText: 'missing-new' },
          { oldString: 'a', newString: 'b' },
          { old_string: 'c', new_string: 'd' },
        ],
      }),
      [
        {
          kind: 'edit',
          path: 'src/c.ts',
          edits: [
            { oldText: 'a', newText: 'b' },
            { oldText: 'c', newText: 'd' },
          ],
          replaceAll: false,
        },
      ],
    );
    assert.deepEqual(
      extractMutationOperations('edit', {
        path: 'src/c.ts',
        edits: [{ oldText: 1, newText: true }],
      }),
      [],
    );
    assert.deepEqual(
      extractMutationOperations('edit', { path: 'src/c.ts', edits: [] }),
      [],
    );
    assert.deepEqual(
      extractMutationOperations('edit', { path: 'src/c.ts', oldText: 'a' }),
      [],
    );
    assert.equal(
      extractMutationOperations('edit', {
        path: '  ',
        oldText: 'a',
        newText: 'b',
      }).length,
      0,
    );
  });

  it('parses patch variants, moves, multiple hunks, and skipped markers', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File:   src/new.ts  ',
      '+line one',
      'not a plus line',
      '+line two',
      '*** Add File:   ',
      '+ignored',
      '*** Delete File:   ',
      '*** Delete File: src/gone.ts',
      '*** Update File: old/name.ts',
      '*** Move to: src/moved.ts',
      '@@',
      '*** End of File',
      ' keep',
      '-remove',
      '+add',
      '@@',
      '+second',
      '@@',
      '*** Update File:   ',
      ' orphan',
      '*** End Patch',
    ].join('\n');
    assert.deepEqual(extractMutationOperations('patch', { patch }), [
      {
        kind: 'write',
        path: 'src/new.ts',
        content: 'line one\nline two',
      },
      { kind: 'delete', path: 'src/gone.ts' },
      {
        kind: 'patch',
        path: 'src/moved.ts',
        sourcePath: 'old/name.ts',
        addedLines: ['add', 'second'],
        hunks: [
          {
            oldLines: ['keep', 'remove'],
            newLines: ['keep', 'add'],
          },
          { oldLines: [], newLines: ['second'] },
        ],
      },
    ]);
    assert.deepEqual(
      extractMutationOperations('patch', {
        patchText: [
          '*** Begin Patch',
          '*** Add File: "src/my file.ts"',
          '+export const spaced = 1;',
          '*** Delete File: "src/old file.ts"',
          '*** Update File: "src/a.ts"',
          '*** Move to: "src/b.ts"',
          '@@',
          '+const moved = 2;',
          '*** End Patch',
        ].join('\n'),
      }),
      [
        {
          kind: 'write',
          path: 'src/my file.ts',
          content: 'export const spaced = 1;',
        },
        { kind: 'delete', path: 'src/old file.ts' },
        {
          kind: 'patch',
          path: 'src/b.ts',
          sourcePath: 'src/a.ts',
          addedLines: ['const moved = 2;'],
          hunks: [{ oldLines: [], newLines: ['const moved = 2;'] }],
        },
      ],
    );
    assert.deepEqual(extractMutationOperations('patch', { text: patch }), extractMutationOperations('patch', { patch }));
    assert.deepEqual(extractMutationOperations('patch', {}), []);
    assert.deepEqual(
      extractMutationOperations('patch', { patchText: 'ordinary text' }),
      [],
    );
  });

  it('extracts partial reads across offset and line-range aliases', () => {
    assert.deepEqual(
      extractReadOperation('read', {
        file_path: '  /tmp/a.ts  ',
        startLine: 0,
      }),
      { path: '/tmp/a.ts', partial: true },
    );
    assert.deepEqual(
      extractReadOperation('read', { path: '/tmp/a.ts', endLine: 5 }),
      { path: '/tmp/a.ts', partial: true },
    );
    assert.equal(extractReadOperation('read', { path: '   ' }), undefined);
    assert.equal(extractReadOperation('read', {}), undefined);
    assert.deepEqual(
      extractReadOperation('read', { path: '/tmp/a.ts', offset: '5' }),
      { path: '/tmp/a.ts', partial: false },
    );
  });

  it('extracts text from arrays, output fallback, and empty results', () => {
    assert.equal(extractTextFromToolResult({ content: 'x' } as never), 'x');
    assert.equal(
      extractTextFromToolResult({
        content: [
          { type: 'file', path: '/a' },
          { type: 'text', text: 'one' },
          { type: 'text', text: 'two' },
        ],
      } as never),
      'one\ntwo',
    );
    assert.equal(extractTextFromToolResult({ content: [] } as never), '');
    assert.equal(
      extractTextFromToolResult({ content: {}, output: 'fallback' } as never),
      'fallback',
    );
    assert.equal(
      extractTextFromToolResult({ content: {}, output: 7 } as never),
      '',
    );
  });

  it('appends text without mutating results and skips empty additions', () => {
    const original = { content: 'body', output: 'kept' };
    assert.equal(appendTextToToolResult(original, ''), original);
    assert.deepEqual(appendTextToToolResult(original, 'extra'), {
      content: 'body\nextra',
      output: 'kept',
    });
    assert.deepEqual(appendTextToToolResult({ content: '' }, 'extra'), {
      content: 'extra',
    });
    assert.deepEqual(
      appendTextToToolResult({ content: [{ type: 'text', text: 'one' }] }, 'two'),
      {
        content: [
          { type: 'text', text: 'one' },
          { type: 'text', text: 'two' },
        ],
      },
    );
    assert.deepEqual(
      appendTextToToolResult({ content: 42, output: 'o' } as never, 'extra'),
      { content: 'extra', output: 'o' },
    );
  });

  it('applies patch hunks in order and rejects unmatched hunks', () => {
    const previous = 'alpha\r\nbeta\r\ngamma\r\ndelta\r\n';
    assert.equal(applyPatchHunks(previous, []), 'alpha\nbeta\ngamma\ndelta\n');
    assert.equal(
      applyPatchHunks(previous, [
        { oldLines: ['alpha', 'beta'], newLines: ['A', 'B', 'C'] },
        { oldLines: ['gamma'], newLines: ['G'] },
      ]),
      'A\nB\nC\nG\ndelta\n',
    );
    assert.equal(
      applyPatchHunks(previous, [{ oldLines: [], newLines: ['start'] }]),
      'start\nalpha\nbeta\ngamma\ndelta\n',
    );
    assert.equal(
      applyPatchHunks(previous, [
        { oldLines: ['delta'], newLines: ['D'] },
        { oldLines: [], newLines: ['after'] },
      ]),
      'alpha\nbeta\ngamma\nD\nafter\n',
    );
    assert.equal(
      applyPatchHunks(previous, [
        { oldLines: ['missing'], newLines: ['x'] },
      ]),
      undefined,
    );
    assert.equal(
      applyPatchHunks('a\nb\n', [
        { oldLines: ['a'], newLines: ['x'] },
        { oldLines: ['a'], newLines: ['y'] },
      ]),
      undefined,
    );
  });
});
