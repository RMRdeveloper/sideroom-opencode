import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createSideroomBus } from '../../shared/bus.ts';
import { DEFAULT_SIDEROOM_SETTINGS } from '../../shared/config.ts';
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
      await registerGuidelines(host.ctx, bus);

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

      await host.runSessionHook('compaction', {
        sessionID: 'ses_1',
        agent: 'build',
        model: { id: 'm', providerID: 'p' },
        system: [],
        messages: [],
        options: {},
        tools: {},
      } as never);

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
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
