import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createSideroomBus } from '../../shared/bus.ts';
import { DEFAULT_SIDEROOM_SETTINGS } from '../../shared/config.ts';
import { createSessionEvents } from '../../shared/session-events.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { GUIDELINES_TOOL_NAME } from './catalog.ts';
import { registerGuidelines } from './index.ts';
import { GUIDELINES_REMINDER_HEADING } from './prompt.ts';

describe('guidelines extension (OpenCode v2)', () => {
  it('blocks write to source file until sideroom_guidelines loads contract and language guide', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerGuidelines(host.ctx, bus, {
        loadSettings: () => ({
          ...DEFAULT_SIDEROOM_SETTINGS,
          review: { ...DEFAULT_SIDEROOM_SETTINGS.review, skipWhenVerified: false },
        }),
      });

      const system: SystemPart[] = [];
      await host.runSessionHook('context', {
        sessionID: 'ses_1',
        agent: 'build',
        model: { id: 'm', providerID: 'p' },
        system,
        messages: [],
        options: {},
        tools: {},
      } as never);
      assert.ok(system.some((part) => part.text.includes(GUIDELINES_REMINDER_HEADING)));

      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'write',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_w1' as never,
            input: { path: 'src/index.ts', content: 'export const x = 1;\n' },
          }),
        /sideroom_guidelines/i,
      );

      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_md' as never,
        input: { path: 'README.md', content: '# Hi\n' },
      });

      const loaded = await host.invokeTool(
        GUIDELINES_TOOL_NAME,
        { path: 'src/index.ts' },
        { sessionID: 'ses_1' as never, id: 'call_g1' as never },
      );
      await host.runToolAfter({
        tool: GUIDELINES_TOOL_NAME,
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g1' as never,
        input: { path: 'src/index.ts' },
        status: 'completed',
        result: loaded,
      });

      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_w2' as never,
        input: { path: 'src/index.ts', content: 'export const x = 1;\n' },
      });
      await host.runToolAfter({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_w2' as never,
        input: { path: 'src/index.ts', content: 'export const x = 1;\n' },
        status: 'completed',
        result: { content: 'Wrote src/index.ts' },
      });

      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
      assert.match(host.syntheticCalls[0]?.text ?? '', /src\/index\.ts/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('loads project-local overlay from .opencode/sideroom/ and resets guides on compaction', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-local-'));
    try {
      mkdirSync(join(root, '.opencode', 'sideroom'), { recursive: true });
      writeFileSync(
        join(root, '.opencode', 'sideroom', 'guidelines.md'),
        'Always prefer explicit return types.',
      );

      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const sessionEvents = createSessionEvents(host.ctx);
      await registerGuidelines(host.ctx, bus, { sessionEvents });

      const loaded = await host.invokeTool(
        GUIDELINES_TOOL_NAME,
        { path: 'src/app.ts' },
        { sessionID: 'ses_1' as never, id: 'call_g1' as never },
      );
      const text = Array.isArray(loaded.content)
        ? loaded.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
        : String(loaded.content ?? '');
      assert.match(text, /Always prefer explicit return types/);

      await host.runToolAfter({
        tool: GUIDELINES_TOOL_NAME,
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g1' as never,
        input: { path: 'src/app.ts' },
        status: 'completed',
        result: loaded,
      });

      host.emitHostEvent('session.compaction.ended', { sessionID: 'ses_1' });
      await host.flushEvents();

      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'write',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_2' as never,
            id: 'call_w3' as never,
            input: { path: 'src/app.ts', content: 'export const y = 2;\n' },
          }),
        /sideroom_guidelines/i,
      );
      sessionEvents.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('lists every target missing a guide in one rejection and requires delivered content to match', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-multi-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerGuidelines(host.ctx, bus);
      const patchText = [
        '*** Begin Patch',
        '*** Add File: src/a.ts',
        '+export const a = 1;',
        '*** Add File: src/b.ts',
        '+export const b = 2;',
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
            id: 'call_patch_all' as never,
            input: { patchText },
          }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /src\/a\.ts/);
          assert.match(error.message, /src\/b\.ts/);
          return true;
        },
      );

      await host.invokeTool(
        GUIDELINES_TOOL_NAME,
        { path: 'src/a.ts' },
        { sessionID: 'ses_1' as never, id: 'call_g_trunc' as never },
      );
      await host.runToolAfter({
        tool: GUIDELINES_TOOL_NAME,
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g_trunc' as never,
        input: { path: 'src/a.ts' },
        status: 'completed',
        result: { content: [{ type: 'text', text: 'truncated' }] },
      });
      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'write',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_w_still_blocked' as never,
            input: { path: 'src/a.ts', content: 'export const a = 2;\n' },
          }),
        /sideroom_guidelines/i,
      );

      const loadedAgain = await host.invokeTool(
        GUIDELINES_TOOL_NAME,
        { path: 'src/a.ts' },
        { sessionID: 'ses_1' as never, id: 'call_g_ok' as never },
      );
      await host.runToolAfter({
        tool: GUIDELINES_TOOL_NAME,
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g_ok' as never,
        input: { path: 'src/a.ts' },
        status: 'completed',
        result: loadedAgain,
      });
      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_w_ok' as never,
        input: { path: 'src/a.ts', content: 'export const a = 2;\n' },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('gates unrecognized file types when guidelines.gateUnrecognized is enabled via plugin options', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-gate-'));
    const configDir = mkdtempSync(
      join(tmpdir(), 'sideroom-guidelines-gate-cfg-'),
    );
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;
    try {
      const host = createFakeOpenCodeHost(root, {
        guidelines: { gateUnrecognized: true },
      });
      const bus = createSideroomBus();
      await registerGuidelines(host.ctx, bus);
      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'write',
            codemode: false,
            sessionID: 'ses_1' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_md' as never,
            input: { path: 'README.md', content: '# Hi\n' },
          }),
        /sideroom_guidelines/i,
      );
      const loaded = await host.invokeTool(
        GUIDELINES_TOOL_NAME,
        { path: 'README.md' },
        { sessionID: 'ses_1' as never, id: 'call_g_md' as never },
      );
      await host.runToolAfter({
        tool: GUIDELINES_TOOL_NAME,
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g_md' as never,
        input: { path: 'README.md' },
        status: 'completed',
        result: loaded,
      });
      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_md_ok' as never,
        input: { path: 'README.md', content: '# Hi\n' },
      });
    } finally {
      if (previousConfigDir === undefined) {
        delete process.env.SIDEROOM_CONFIG_DIR;
      } else {
        process.env.SIDEROOM_CONFIG_DIR = previousConfigDir;
      }
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
