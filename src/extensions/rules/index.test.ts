import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSideroomBus } from '../../shared/bus.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerRules } from './index.ts';

describe('rules extension (OpenCode v2)', () => {
  it('blocks write with braceless conditional and degrades after 3 blocks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRules(host.ctx, bus);

      const badWrite = () =>
        host.runToolBefore({
          tool: 'write',
          codemode: false,
          sessionID: 'ses_1' as never,
          agent: 'build' as never,
          messageID: 'msg_1' as never,
          id: 'call_1' as never,
          input: {
            path: 'src/bad.ts',
            content: 'export function f(a: boolean) {\n  if (a) return 1;\n  return 0;\n}\n',
          },
        });

      await assert.rejects(badWrite, /brac|curly|if/i);
      await assert.rejects(badWrite, /brac|curly|if/i);
      await assert.rejects(badWrite, /brac|curly|if/i);

      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_4' as never,
        input: {
          path: 'src/bad.ts',
          content: 'export function f(a: boolean) {\n  if (a) return 1;\n  return 0;\n}\n',
        },
      });

      const afterEvent = {
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_4' as never,
        input: { path: 'src/bad.ts' },
        status: 'completed' as const,
        result: { content: 'Wrote src/bad.ts' },
      };
      await host.runToolAfter(afterEvent);
      assert.match(String(afterEvent.result.content), /src\/bad\.ts/);
      assert.ok((bus.readRulesStatus('ses_1')?.degradedRules.length ?? 0) > 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('appends warning notes for console.log added via edit without blocking', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-warn-'));
    try {
      const target = join(root, 'app.ts');
      writeFileSync(target, 'export function run() {\n  return 1;\n}\n');
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRules(host.ctx, bus);

      await host.runToolBefore({
        tool: 'edit',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_edit' as never,
        input: {
          filePath: 'app.ts',
          oldString: '  return 1;',
          newString: '  console.log("debug");\n  return 1;',
        },
      });

      const afterEvent = {
        tool: 'edit',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_edit' as never,
        input: { filePath: 'app.ts' },
        status: 'completed' as const,
        result: { content: 'Edited app.ts' },
      };
      await host.runToolAfter(afterEvent);
      assert.match(String(afterEvent.result.content), /console\.log|debug/i);
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('blocks braceless conditionals added via patch tool', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-patch-'));
    try {
      const target = join(root, 'patched.ts');
      writeFileSync(target, 'export function run(ok: boolean) {\n  return 1;\n}\n');
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRules(host.ctx, bus);

      const patchText = [
        '*** Begin Patch',
        '*** Update File: patched.ts',
        '@@',
        ' export function run(ok: boolean) {',
        '+  if (!ok) return 0;',
        '   return 1;',
        ' }',
        '*** End Patch',
      ].join('\n');

      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'patch',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_patch' as never,
            input: { patchText },
          }),
        /brac|curly|if/i,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
