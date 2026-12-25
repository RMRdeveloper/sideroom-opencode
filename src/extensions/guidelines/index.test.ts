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
import {
  GUIDELINE_SKILL_PATH,
  GUIDELINES_TOOL_NAME,
  LANGUAGE_GUIDES,
} from './catalog.ts';
import {
  registerGuidelineReview,
  registerGuidelines,
} from './index.ts';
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

  it('normalizes tool input, respects loaded and forced state, and respects aborts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-input-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerGuidelines(host.ctx, bus, {
        loadSettings: () => DEFAULT_SIDEROOM_SETTINGS,
      });
      const typescriptGuide = LANGUAGE_GUIDES.find(
        (guide) => guide.fileName === 'typescript.md',
      );
      const pythonGuide = LANGUAGE_GUIDES.find(
        (guide) => guide.fileName === 'python.md',
      );
      assert.ok(typescriptGuide !== undefined);
      assert.ok(pythonGuide !== undefined);

      const skillOnly = await loadGuideTool(host, 'ses_1', 'call_skill', null);
      assert.deepEqual(pathsOf(skillOnly), [GUIDELINE_SKILL_PATH]);

      const both = await loadGuideTool(host, 'ses_1', 'call_both', {
        path: '  src/app.ts  ',
        paths: ['  src/script.py  ', '', 42, 'src/app.ts', '   '],
        force: false,
      });
      assert.deepEqual(pathsOf(both), [
        typescriptGuide.path,
        pythonGuide.path,
      ]);

      const forced = await loadGuideTool(host, 'ses_1', 'call_force', {
        force: true,
        path: 'src/script.py',
      });
      assert.deepEqual(pathsOf(forced), [
        GUIDELINE_SKILL_PATH,
        pythonGuide.path,
      ]);

      const forcedEmpty = await loadGuideTool(host, 'ses_1', 'call_force_empty', {
        path: 42,
        paths: 'not-an-array',
        force: true,
      });
      assert.deepEqual(pathsOf(forcedEmpty), [GUIDELINE_SKILL_PATH]);

      const alreadyLoaded = await loadGuideTool(host, 'ses_1', 'call_already', []);
      assert.deepEqual(pathsOf(alreadyLoaded), []);
      const alreadyText = Array.isArray(alreadyLoaded.content)
        ? alreadyLoaded.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n')
        : String(alreadyLoaded.content ?? '');
      assert.match(alreadyText, /already loaded/);

      const primitive = await loadGuideTool(host, 'ses_1', 'call_primitive', 'x');
      assert.deepEqual(pathsOf(primitive), []);

      await assert.rejects(
        () =>
          host.invokeTool(
            GUIDELINES_TOOL_NAME,
            { path: 'src/app.ts' },
            {
              sessionID: 'ses_1' as never,
              id: 'call_aborted' as never,
              signal: AbortSignal.abort(),
            },
          ),
        /abort/i,
      );

      let checks = 0;
      const signal = {
        throwIfAborted() {
          checks += 1;
          if (checks === 2) {
            throw new Error('late abort');
          }
        },
      };
      await assert.rejects(
        () =>
          host.invokeTool(
            GUIDELINES_TOOL_NAME,
            { path: 'src/app.ts' },
            {
              sessionID: 'ses_1' as never,
              id: 'call_late_abort' as never,
              signal: signal as never,
            },
          ),
        /late abort/,
      );
      assert.equal(checks, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('advances turns on prompt, resets on session events, and preserves the reminder mention', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-turn-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      let running = false;
      await registerGuidelines(host.ctx, bus, {
        loadSettings: () => ({
          ...DEFAULT_SIDEROOM_SETTINGS,
          guidelines: {
            ...DEFAULT_SIDEROOM_SETTINGS.guidelines,
            ttlTurns: 1,
          },
        }),
        isSessionRunning: () => running,
      });
      const system: SystemPart[] = [];
      for (let index = 0; index < 2; index += 1) {
        await host.runSessionHook('context', {
          sessionID: 'ses_1',
          agent: 'build',
          model: { id: 'm', providerID: 'p' },
          system,
          messages: [],
          options: {},
          tools: {},
        } as never);
      }
      assert.equal(system.length, 1);
      assert.ok((system[0]?.text ?? '').includes(GUIDELINES_REMINDER_HEADING));

      await loadGuideTool(host, 'ses_1', 'turn_load', { path: 'src/app.ts' });
      await writeSource(host, 'ses_1', 'turn_ok_1');
      running = true;
      await host.runSessionHook('prompt', {
        sessionID: 'ses_1' as never,
      } as never);
      await writeSource(host, 'ses_1', 'turn_ok_2');
      running = false;
      await host.runSessionHook('prompt', {
        sessionID: 'ses_1' as never,
      } as never);
      await assert.rejects(
        () => writeSource(host, 'ses_1', 'turn_blocked'),
        /sideroom_guidelines/i,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }

    const eventRoot = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-events-'));
    const host = createFakeOpenCodeHost(eventRoot);
    const sessionEvents = createSessionEvents(host.ctx);
    try {
      await registerGuidelines(host.ctx, createSideroomBus(), {
        loadSettings: () => DEFAULT_SIDEROOM_SETTINGS,
        sessionEvents,
      });
      for (const eventType of [
        'session.compaction.ended',
        'session.forked',
        'session.revert.staged',
        'session.revert.committed',
        'session.revert.cleared',
        'session.deleted',
      ]) {
        await loadGuideTool(host, 'ses_event', `load_${eventType}`, {
          path: 'src/app.ts',
        });
        await writeSource(host, 'ses_event', `ok_${eventType}`);
        host.emitHostEvent(eventType, { sessionID: 'ses_event' });
        await host.flushEvents();
        await assert.rejects(
          () => writeSource(host, 'ses_event', `blocked_${eventType}`),
          /sideroom_guidelines/i,
        );
      }

      await loadGuideTool(host, 'ses_keep', 'keep_load', {
        path: 'src/app.ts',
      });
      host.emitHostEvent('session.compaction.ended', {});
      host.emitHostEvent('session.forked', {});
      host.emitHostEvent('session.revert.staged', {});
      host.emitHostEvent('session.revert.committed', {});
      host.emitHostEvent('session.revert.cleared', {});
      host.emitHostEvent('session.deleted', {});
      await host.flushEvents();
      await host.runSessionHook('prompt', {
        sessionID: 'ses_keep' as never,
      } as never);
      await writeSource(host, 'ses_keep', 'keep_ok');
    } finally {
      sessionEvents.dispose();
      rmSync(eventRoot, { recursive: true, force: true });
    }
  });

  it('skips review registration when requested and supports direct review registration defaults', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-skip-'));
    const reviewRoot = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-review-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-review-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerGuidelines(host.ctx, bus, {
        skipReview: true,
        loadSettings: () => ({
          ...DEFAULT_SIDEROOM_SETTINGS,
          review: {
            ...DEFAULT_SIDEROOM_SETTINGS.review,
            skipWhenVerified: false,
          },
        }),
      });
      await loadGuideTool(host, 'ses_skip', 'skip_load', { path: 'src/app.ts' });
      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_skip' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'skip_write' as never,
        input: { path: 'src/app.ts', content: 'export const value = 1;\n' },
      });
      await host.runToolAfter({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_skip' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'skip_write' as never,
        input: { path: 'src/app.ts' },
        status: 'completed',
        result: { content: 'ok' },
      });
      await host.runIdle('ses_skip');
      assert.equal(host.syntheticCalls.length, 0);

      const reviewHost = createFakeOpenCodeHost(reviewRoot);
      const reviewBus = createSideroomBus();
      await registerGuidelineReview(reviewHost.ctx, reviewBus);
      await reviewHost.runIdle('ses_review');
      assert.equal(reviewHost.syntheticCalls.length, 0);
      await reviewHost.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_review' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'review_write' as never,
        input: { path: 'src/app.ts', content: 'export const value = 1;\n' },
      });
    } finally {
      if (previousConfigDir === undefined) {
        delete process.env.SIDEROOM_CONFIG_DIR;
      } else {
        process.env.SIDEROOM_CONFIG_DIR = previousConfigDir;
      }
      rmSync(root, { recursive: true, force: true });
      rmSync(reviewRoot, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});

async function loadGuideTool(
  host: ReturnType<typeof createFakeOpenCodeHost>,
  sessionID: string,
  id: string,
  input: unknown,
) {
  const result = await host.invokeTool(GUIDELINES_TOOL_NAME, input, {
    sessionID: sessionID as never,
    id: id as never,
  });
  await host.runToolAfter({
    tool: GUIDELINES_TOOL_NAME,
    codemode: false,
    sessionID: sessionID as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: id as never,
    input: input as Record<string, unknown>,
    status: 'completed',
    result,
  });
  return result;
}

function pathsOf(result: unknown): readonly string[] {
  return (
    result as {
      readonly metadata?: { readonly paths?: readonly string[] };
    }
  ).metadata?.paths ?? [];
}

async function writeSource(
  host: ReturnType<typeof createFakeOpenCodeHost>,
  sessionID: string,
  id: string,
): Promise<void> {
  await host.runToolBefore({
    tool: 'write',
    codemode: false,
    sessionID: sessionID as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: id as never,
    input: { path: 'src/app.ts', content: 'export const value = 1;\n' },
  });
}
