import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
