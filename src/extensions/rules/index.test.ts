import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSideroomBus } from '../../shared/bus.ts';
import { DEFAULT_SIDEROOM_SETTINGS } from '../../shared/config.ts';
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

  it('blocks braceless conditionals added through a fuzzy edit when exact text does not match', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-fuzzy-'));
    try {
      writeFileSync(
        join(root, 'app.ts'),
        'export function run(ok: boolean) {\n  const msg = "don’t";\n  return 1;\n}\n',
      );
      const host = createFakeOpenCodeHost(root);
      await registerRules(host.ctx, createSideroomBus());
      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'edit',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_fuzzy' as never,
            input: {
              filePath: 'app.ts',
              oldString: "  const msg = \"don't\";",
              newString: "  const msg = \"don't\";\n  if (ok) return 2;",
            },
          }),
        /brac|curly|if/i,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports blocking violations from every file of a multi-file patch in one rejection', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-multipatch-'));
    try {
      writeFileSync(
        join(root, 'a.ts'),
        'export function a(ok: boolean) {\n  return 1;\n}\n',
      );
      writeFileSync(
        join(root, 'b.ts'),
        'export function b(ok: boolean) {\n  return 1;\n}\n',
      );
      const host = createFakeOpenCodeHost(root);
      await registerRules(host.ctx, createSideroomBus());
      const patchText = [
        '*** Begin Patch',
        '*** Update File: a.ts',
        '@@',
        ' export function a(ok: boolean) {',
        '+  if (!ok) return 0;',
        '   return 1;',
        ' }',
        '*** Update File: b.ts',
        '@@',
        ' export function b(ok: boolean) {',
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
            id: 'call_multi' as never,
            input: { patchText },
          }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /a\.ts/);
          assert.match(error.message, /b\.ts/);
          return true;
        },
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('applies per-rule severities and circuit breaker thresholds from configuration', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-config-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRules(host.ctx, bus, {
        loadSettings: () => ({
          ...DEFAULT_SIDEROOM_SETTINGS,
          rules: {
            ...DEFAULT_SIDEROOM_SETTINGS.rules,
            blocking: ['explicit-any'],
            notes: ['braced-conditionals'],
            hints: [],
            degradeAfter: 2,
            resetAfter: 2,
          },
        }),
      });
      const noteInput = {
        path: 'src/note.ts',
        content:
          'export function f(ok: boolean) {\n  if (ok) return 1;\n  return 0;\n}\n',
      };
      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_note' as never,
        input: noteInput,
      });
      const afterNote = {
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_note' as never,
        input: noteInput,
        status: 'completed' as const,
        result: { content: 'Wrote src/note.ts' },
      };
      await host.runToolAfter(afterNote);
      assert.match(String(afterNote.result.content), /Sideroom rules/);
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);

      const anyWrite = () =>
        host.runToolBefore({
          tool: 'write',
          codemode: false,
          sessionID: 'ses_1' as never,
          agent: 'build' as never,
          messageID: 'msg_1' as never,
          id: 'call_any' as never,
          input: { path: 'src/any.ts', content: 'export const v: any = 1;\n' },
        });
      await assert.rejects(anyWrite, /any/i);
      await assert.rejects(anyWrite, /any/i);
      await anyWrite();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
