import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSessionEvents } from '../../shared/session-events.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerModifiedFiles } from './index.ts';

describe('modified-files extension (OpenCode v2)', () => {
  it('tracks successful write, edit, and patch mutations in recency order and supports clearing', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const updates: unknown[] = [];
    const controller = await registerModifiedFiles(host.ctx, {
      onFilesUpdated: (payload) => {
        updates.push(payload);
      },
    });

    await host.runToolAfter({
      tool: 'write',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'c1' as never,
      input: { path: 'src/a.ts', content: 'export const a = 1;' },
      status: 'completed',
      result: { content: 'ok' },
    });

    await host.runToolAfter({
      tool: 'edit',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'c2' as never,
      input: { filePath: 'src/b.ts', oldString: 'x', newString: 'y' },
      status: 'completed',
      result: { content: 'ok' },
    });

    await host.runToolAfter({
      tool: 'write',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'c3' as never,
      input: { path: 'src/fail.ts', content: 'bad' },
      status: 'error',
      error: { message: 'failed' } as never,
    });

    await host.runToolAfter({
      tool: 'patch',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'c4' as never,
      input: {
        patchText: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n+const z = 1;\n*** End Patch',
      },
      status: 'completed',
      result: { content: 'ok' },
    });

    const files = await controller.getFiles('ses_1');
    assert.deepEqual(files, [
      { path: '/tmp/project/src/a.ts', toolName: 'edit' },
      { path: '/tmp/project/src/b.ts', toolName: 'edit' },
    ]);
    assert.equal(updates.length, 3);

    await controller.clearFiles('ses_1');
    assert.deepEqual(await controller.getFiles('ses_1'), []);
  });
});

describe('modified-files persistence and reconstruction', () => {
  it('loads stored snapshots once, ignores invalid snapshots, and clears files', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const updates: unknown[] = [];
    host.storage.set('sideroom:modified-files:ses_stored', {
      files: [{ path: '/tmp/project/src/a.ts', toolName: 'write' }],
    });
    host.storage.set('sideroom:modified-files:ses_bad', {
      files: [{ path: 42, toolName: 'edit' }],
    });
    const controller = await registerModifiedFiles(host.ctx, {
      onFilesUpdated: (payload) => {
        updates.push(payload);
      },
    });

    assert.deepEqual(await controller.getFiles('ses_stored'), [
      { path: '/tmp/project/src/a.ts', toolName: 'write' },
    ]);
    host.storage.set('sideroom:modified-files:ses_stored', {
      files: [{ path: '/tmp/project/src/changed.ts', toolName: 'edit' }],
    });
    assert.deepEqual(await controller.getFiles('ses_stored'), [
      { path: '/tmp/project/src/a.ts', toolName: 'write' },
    ]);
    assert.deepEqual(await controller.getFiles('ses_bad'), []);
    assert.deepEqual(await controller.getFiles('ses_missing'), []);

    await controller.clearFiles('ses_missing');
    assert.deepEqual(host.storage.get('sideroom:modified-files:ses_missing'), {
      files: [],
    });
    assert.deepEqual(updates.at(-1), {
      sessionID: 'ses_missing',
      files: [],
      cwd: '/tmp/project',
    });
  });

  it('handles patch adds, edits, deletes, invalid inputs, and statuses', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const updates: unknown[] = [];
    const controller = await registerModifiedFiles(host.ctx, {
      onFilesUpdated: (payload) => {
        updates.push(payload);
      },
    });
    const after = async (
      input: Record<string, unknown>,
      tool = 'patch',
      status: 'completed' | 'error' = 'completed',
      sessionID = 'ses_ops',
    ): Promise<void> => {
      await host.runToolAfter({
        tool,
        codemode: false,
        sessionID: sessionID as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: `call_${String(updates.length)}` as never,
        input,
        status,
        result: { content: 'ok' },
      } as never);
    };

    await after(
      {
        patchText: [
          '*** Begin Patch',
          '*** Add File: src/new.ts',
          '+export const created = 1;',
          '*** Update File: src/edit.ts',
          '@@',
          ' const old = 1;',
          '+const changed = 2;',
          '*** Delete File: src/deleted.ts',
          '*** End Patch',
        ].join('\n'),
      },
    );
    assert.deepEqual(await controller.getFiles('ses_ops'), [
      { path: '/tmp/project/src/edit.ts', toolName: 'edit' },
      { path: '/tmp/project/src/new.ts', toolName: 'write' },
    ]);
    const afterChanges = updates.length;
    await after({
      patchText: '*** Begin Patch\n*** Delete File: src/deleted.ts\n*** End Patch',
    });
    assert.equal(updates.length, afterChanges);

    await after({ patchText: 'ordinary text' });
    await after({ path: 'src/wrong.ts' }, 'read');
    await after({ path: 'src/error.ts', content: 'x' }, 'write', 'error');
    await after({ path: '   ', content: 'x' }, 'write');
    await after(
      { patchText: '*** Begin Patch\n*** Delete File: src/x.ts\n*** End Patch' },
      'patch',
      'completed',
      'ses_other',
    );
    assert.deepEqual(await controller.getFiles('ses_ops'), [
      { path: '/tmp/project/src/edit.ts', toolName: 'edit' },
      { path: '/tmp/project/src/new.ts', toolName: 'write' },
    ]);
    assert.deepEqual(await controller.getFiles('ses_other'), []);

    await after({ path: 'src/at.ts', content: 'x' }, 'write');
    await after(
      { filePath: ' @src/at.ts ', oldString: 'x', newString: 'y' },
      'edit',
    );
    assert.deepEqual(await controller.getFiles('ses_ops'), [
      { path: '/tmp/project/src/at.ts', toolName: 'edit' },
      { path: '/tmp/project/src/edit.ts', toolName: 'edit' },
      { path: '/tmp/project/src/new.ts', toolName: 'write' },
    ]);
  });

  it('reconstructs modified files from session history on fork and revert events', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const sessionEvents = createSessionEvents(host.ctx);
    const updates: Array<{
      readonly sessionID: string;
      readonly files: readonly { readonly path: string }[];
      readonly cwd: string;
    }> = [];
    try {
      const controller = await registerModifiedFiles(host.ctx, {
        sessionEvents,
        onFilesUpdated: (payload) => {
          updates.push(payload);
        },
      });
      const history = [
        {
          type: 'assistant',
          content: [
            {
              type: 'tool',
              name: 'write',
              state: {
                status: 'completed',
                input: { path: 'src/a.ts', content: 'a' },
              },
            },
            {
              type: 'tool',
              name: 'read',
              state: { status: 'completed', input: { path: 'src/read.ts' } },
            },
            {
              type: 'tool',
              name: 'edit',
              state: {
                status: 'completed',
                input: { filePath: 'src/b.ts', oldString: 'x', newString: 'y' },
              },
            },
            {
              type: 'tool',
              name: 'write',
              state: { status: 'error', input: { path: 'src/fail.ts' } },
            },
            {
              type: 'tool',
              name: 'patch',
              state: {
                status: 'completed',
                input: {
                  patchText: [
                    '*** Begin Patch',
                    '*** Add File: src/c.ts',
                    '+export const c = 1;',
                    '*** Delete File: src/gone.ts',
                    '*** End Patch',
                  ].join('\n'),
                },
              },
            },
          ],
        },
      ];
      host.setSessionContext('ses_history', history);

      host.emitHostEvent('session.forked', { sessionID: 'ses_history' });
      host.emitHostEvent('session.forked', {});
      host.emitHostEvent('session.revert.committed', {});
      await host.flushEvents();
      assert.deepEqual(await controller.getFiles('ses_history'), [
        { path: '/tmp/project/src/c.ts', toolName: 'write' },
        { path: '/tmp/project/src/b.ts', toolName: 'edit' },
        { path: '/tmp/project/src/a.ts', toolName: 'write' },
      ]);
      assert.deepEqual(
        host.storage.get('sideroom:modified-files:ses_history'),
        {
          files: [
            { path: '/tmp/project/src/c.ts', toolName: 'write' },
            { path: '/tmp/project/src/b.ts', toolName: 'edit' },
            { path: '/tmp/project/src/a.ts', toolName: 'write' },
          ],
        },
      );
      assert.equal(updates.at(-1)?.sessionID, 'ses_history');
      assert.equal(updates.at(-1)?.cwd, '/tmp/project');

      host.setSessionContext('ses_history', []);
      host.emitHostEvent('session.revert.committed', {
        sessionID: 'ses_history',
      });
      await host.flushEvents();
      assert.deepEqual(await controller.getFiles('ses_history'), []);

      host.setSessionContext('ses_history', history);
      host.emitHostEvent('session.revert.cleared', {
        sessionID: 'ses_history',
      });
      await host.flushEvents();
      assert.equal((await controller.getFiles('ses_history')).length, 3);

      host.emitHostEvent('session.revert.cleared', {});
      await host.flushEvents();
      assert.equal((await controller.getFiles('ses_history')).length, 3);

      host.setSessionContext('ses_history', []);
      host.emitHostEvent('session.revert.staged', {
        sessionID: 'ses_history',
      });
      await host.flushEvents();
      assert.deepEqual(await controller.getFiles('ses_history'), []);

      host.emitHostEvent('session.deleted', {});
      host.emitHostEvent('session.deleted', { sessionID: 'ses_history' });
      await host.flushEvents();
      assert.equal(
        host.storage.has('sideroom:modified-files:ses_history'),
        false,
      );
    } finally {
      sessionEvents.dispose();
    }
  });
});
