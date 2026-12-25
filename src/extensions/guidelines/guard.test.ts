import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost, type FakeOpenCodeHost } from '../../shared/test-harness.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import {
  GUIDELINE_SKILL_PATH,
  GUIDELINES_TOOL_NAME,
  LANGUAGE_GUIDES,
} from './catalog.ts';
import {
  advanceGuidelineTurn,
  createGuidelineReadState,
  missingGuidelinesReason,
  recordGuidelineRead,
  registerGuidelineGuard,
  resetGuidelineReadState,
  type GuidelineReadState,
} from './guard.ts';
import type { GuidelinesToolResult } from './execute.ts';

function withTempDir(run: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-guidelines-guard-'));
  return (async () => {
    try {
      await run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  })();
}

async function runReadBefore(
  host: FakeOpenCodeHost,
  options: {
    readonly id?: string;
    readonly sessionID?: string;
    readonly path: string;
    readonly partial?: boolean;
  },
): Promise<void> {
  const input = {
    path: options.path,
    ...(options.partial === true ? { offset: 1 } : {}),
  };
  await host.runToolBefore({
    tool: 'read',
    codemode: false,
    sessionID: (options.sessionID ?? 'ses_1') as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: (options.id ?? 'read_1') as never,
    input,
  } as never);
}

async function runAfter(
  host: FakeOpenCodeHost,
  options: {
    readonly tool: string;
    readonly id?: string;
    readonly sessionID?: string;
    readonly status?: 'completed' | 'error';
    readonly codemode?: boolean;
    readonly input?: Record<string, unknown>;
    readonly result?: unknown;
  },
): Promise<void> {
  await host.runToolAfter({
    tool: options.tool,
    codemode: options.codemode ?? false,
    sessionID: (options.sessionID ?? 'ses_1') as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: (options.id ?? 'read_1') as never,
    input: options.input ?? {},
    status: options.status ?? 'completed',
    result: options.result ?? { content: 'ok' },
  } as never);
}

async function runMutationBefore(
  host: FakeOpenCodeHost,
  options: {
    readonly tool?: string;
    readonly id?: string;
    readonly input?: unknown;
  } = {},
): Promise<void> {
  await host.runToolBefore({
    tool: options.tool ?? 'write',
    codemode: false,
    sessionID: 'ses_1' as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: (options.id ?? 'write_1') as never,
    input: options.input ?? { path: 'src/app.ts', content: 'export const x = 1;\n' },
  } as never);
}

describe('guideline read state helpers', () => {
  it('creates and resets read state while preserving the turn counter', () => {
    const state = createGuidelineReadState();
    assert.equal(state.skillRead, false);
    assert.equal(state.turn, 0);
    assert.equal(state.skillReadAt, undefined);
    assert.equal(state.languageGuidesRead.size, 0);
    assert.equal(state.languageGuidesReadAt.size, 0);
    assert.equal(state.pendingLoads.size, 0);
    assert.equal(state.pendingReads.size, 0);
    state.turn = 4;
    state.skillRead = true;
    state.skillReadAt = 3;
    state.languageGuidesRead.add('guide');
    state.languageGuidesReadAt.set('guide', 2);
    state.pendingLoads.set('load', {
      content: [],
      details: { paths: [] },
    });
    state.pendingReads.set('read', {
      path: 'a',
      cwd: '/tmp',
      partial: false,
    });
    resetGuidelineReadState(state);
    assert.equal(state.turn, 4);
    assert.equal(state.skillRead, false);
    assert.equal(state.skillReadAt, undefined);
    assert.equal(state.languageGuidesRead.size, 0);
    assert.equal(state.languageGuidesReadAt.size, 0);
    assert.equal(state.pendingLoads.size, 0);
    assert.equal(state.pendingReads.size, 0);
  });

  it('advances turns with disabled, immediate, and timed TTL modes', () => {
    const state = createGuidelineReadState();
    state.turn = 2;
    state.skillRead = true;
    state.skillReadAt = 1;
    state.languageGuidesRead.add('guide');
    state.languageGuidesReadAt.set('guide', 1);
    state.pendingLoads.set('load', {
      content: [],
      details: { paths: [] },
    });
    state.pendingReads.set('read', {
      path: 'a',
      cwd: '/tmp',
      partial: false,
    });
    advanceGuidelineTurn(state, 0);
    assert.equal(state.turn, 3);
    assert.equal(state.skillRead, true);
    assert.equal(state.skillReadAt, 1);
    assert.equal(state.languageGuidesRead.has('guide'), true);
    assert.equal(state.pendingLoads.size, 0);
    assert.equal(state.pendingReads.size, 0);

    advanceGuidelineTurn(state, 1);
    assert.equal(state.turn, 4);
    assert.equal(state.skillRead, false);
    assert.equal(state.skillReadAt, undefined);
    assert.equal(state.languageGuidesRead.size, 0);
    assert.equal(state.languageGuidesReadAt.size, 0);

    const negativeTtl = createGuidelineReadState();
    negativeTtl.skillRead = true;
    negativeTtl.languageGuidesRead.add('guide');
    advanceGuidelineTurn(negativeTtl, -1);
    assert.equal(negativeTtl.skillRead, false);
    assert.equal(negativeTtl.languageGuidesRead.size, 0);

    const timed = createGuidelineReadState();
    timed.turn = 2;
    timed.skillRead = true;
    timed.skillReadAt = 2;
    timed.languageGuidesRead.add('recent');
    timed.languageGuidesReadAt.set('recent', 2);
    timed.languageGuidesRead.add('old');
    timed.languageGuidesReadAt.set('old', 1);
    timed.languageGuidesRead.add('unknown');
    advanceGuidelineTurn(timed, 2);
    assert.equal(timed.turn, 3);
    assert.equal(timed.skillRead, true);
    assert.equal(timed.skillReadAt, 2);
    assert.equal(timed.languageGuidesRead.has('recent'), true);
    assert.equal(timed.languageGuidesReadAt.get('recent'), 2);
    assert.equal(timed.languageGuidesRead.has('old'), false);
    assert.equal(timed.languageGuidesReadAt.has('old'), false);
    assert.equal(timed.languageGuidesRead.has('unknown'), false);

    timed.turn = 3;
    timed.languageGuidesRead.clear();
    timed.languageGuidesReadAt.clear();
    timed.languageGuidesRead.add('boundary');
    timed.languageGuidesReadAt.set('boundary', 1);
    advanceGuidelineTurn(timed, 2);
    assert.equal(timed.turn, 4);
    assert.equal(timed.languageGuidesRead.has('boundary'), false);
    assert.equal(timed.skillRead, false);

    const missingTime = createGuidelineReadState();
    missingTime.turn = 5;
    missingTime.skillRead = true;
    missingTime.skillReadAt = 5;
    missingTime.skillReadAt = undefined;
    advanceGuidelineTurn(missingTime, 3);
    assert.equal(missingTime.skillRead, false);
    assert.equal(missingTime.skillReadAt, undefined);
  });

  it('records canonical skill, guide, and unrelated paths', () => {
    const state = createGuidelineReadState();
    state.turn = 3;
    recordGuidelineRead(state, GUIDELINE_SKILL_PATH, '/tmp');
    assert.equal(state.skillRead, true);
    assert.equal(state.skillReadAt, 3);

    for (const guide of LANGUAGE_GUIDES) {
      recordGuidelineRead(state, guide.path, '/tmp');
      assert.equal(state.languageGuidesRead.has(guide.path), true);
      assert.equal(state.languageGuidesReadAt.get(guide.path), 3);
    }

    state.turn = 7;
    const firstGuide = LANGUAGE_GUIDES[0];
    assert.ok(firstGuide !== undefined);
    recordGuidelineRead(state, firstGuide.path, '/tmp');
    assert.equal(state.languageGuidesReadAt.get(firstGuide.path), 7);

    recordGuidelineRead(state, '/tmp/not-tracked.ts', '/tmp');
    recordGuidelineRead(state, '', '/tmp');
    assert.equal(state.languageGuidesRead.size, LANGUAGE_GUIDES.length);
  });

  it('explains missing skill and language guides with optional unrecognized gating', () => {
    const state = createGuidelineReadState();
    assert.equal(missingGuidelinesReason(state, 'README.md'), undefined);
    assert.equal(missingGuidelinesReason(state, 'README.md', false), undefined);
    const gated = missingGuidelinesReason(state, 'README.md', true);
    assert.match(gated ?? '', /Blocked: load the Sideroom coding guidelines before editing README\.md/);
    assert.match(gated ?? '', /sideroom_guidelines/);
    assert.ok((gated ?? '').includes(GUIDELINE_SKILL_PATH));
    assert.doesNotMatch(gated ?? '', /typescript\.md/);

    state.skillRead = true;
    assert.equal(missingGuidelinesReason(state, 'README.md', true), undefined);

    const typescriptGuide = LANGUAGE_GUIDES.find((guide) =>
      guide.fileName === 'typescript.md',
    );
    const javascriptGuide = LANGUAGE_GUIDES.find((guide) =>
      guide.fileName === 'javascript.md',
    );
    assert.ok(typescriptGuide !== undefined);
    assert.ok(javascriptGuide !== undefined);
    const missingBoth = missingGuidelinesReason(createGuidelineReadState(), 'src/app.TS');
    assert.match(missingBoth ?? '', /src\/app\.TS/);
    assert.ok((missingBoth ?? '').includes(GUIDELINE_SKILL_PATH));
    assert.ok((missingBoth ?? '').includes(typescriptGuide.path));
    assert.match(missingBoth ?? '', new RegExp(`${GUIDELINE_SKILL_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},`));

    const missingGuideOnly = missingGuidelinesReason(
      { ...createGuidelineReadState(), skillRead: true },
      'src/app.ts',
    );
    assert.ok(missingGuideOnly !== undefined);
    assert.ok(missingGuideOnly.includes(typescriptGuide.path));
    assert.equal(missingGuideOnly.includes(GUIDELINE_SKILL_PATH), false);

    const missingSkillOnly = missingGuidelinesReason(
      {
        ...createGuidelineReadState(),
        languageGuidesRead: new Set([typescriptGuide.path]),
      },
      'src/app.ts',
    );
    assert.ok(missingSkillOnly !== undefined);
    assert.ok(missingSkillOnly.includes(GUIDELINE_SKILL_PATH));
    assert.equal(missingSkillOnly.includes(typescriptGuide.path), false);

    const wrongGuide = missingGuidelinesReason(
      {
        ...createGuidelineReadState(),
        skillRead: true,
        languageGuidesRead: new Set([javascriptGuide.path]),
      },
      'src/app.ts',
    );
    assert.ok(wrongGuide !== undefined);
    assert.ok(wrongGuide.includes(typescriptGuide.path));

    const complete: GuidelineReadState = {
      ...createGuidelineReadState(),
      skillRead: true,
      languageGuidesRead: new Set([typescriptGuide.path]),
    };
    assert.equal(missingGuidelinesReason(complete, 'src/app.ts'), undefined);
  });
});

describe('guideline guard hooks', () => {
  it('describes missing guides for mutations and skips reads, deletes, and non-file tools', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const sessions = createSessionRegistry(createGuidelineReadState);
      let gate = false;
      let gateCalls = 0;
      await registerGuidelineGuard(host.ctx, sessions, {
        isGateUnrecognized: () => {
          gateCalls += 1;
          return gate;
        },
      });

      await runMutationBefore(host, {
        tool: 'read',
        id: 'read_1',
        input: { path: GUIDELINE_SKILL_PATH },
      });
      assert.equal(sessions.get('ses_1').pendingReads.size, 1);

      await runMutationBefore(host, {
        tool: 'read',
        id: 'read_2',
        input: { offset: 5 },
      });
      assert.equal(sessions.get('ses_1').pendingReads.has('read_2'), false);

      await runMutationBefore(host, { tool: 'shell', id: 'shell_1', input: {} });

      await runMutationBefore(host, {
        tool: 'patch',
        id: 'delete_1',
        input: {
          patchText:
            '*** Begin Patch\n*** Delete File: src/gone.ts\n*** End Patch',
        },
      });

      await runMutationBefore(host, {
        id: 'write_1',
        input: { path: 'README.md', content: '# Hi' },
      });
      assert.equal(gateCalls >= 1, true);

      gate = true;
      await assert.rejects(
        () =>
          runMutationBefore(host, {
            id: 'write_2',
            input: { path: 'README.md', content: '# Hi' },
          }),
        /README\.md/,
      );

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
          runMutationBefore(host, {
            tool: 'patch',
            id: 'patch_1',
            input: { patchText },
          }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /src\/a\.ts/);
          assert.match(error.message, /src\/b\.ts/);
          return true;
        },
      );

      stateRecords(sessions.get('ses_1'));
    });
  });

  it('records skill and guide reads only for complete, full, matching read results', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const sessions = createSessionRegistry(createGuidelineReadState);
      await registerGuidelineGuard(host.ctx, sessions);
      const state = sessions.get('ses_1');
      const skillText = readFileSync(GUIDELINE_SKILL_PATH, 'utf8');
      const guide = LANGUAGE_GUIDES.find((item) => item.fileName === 'typescript.md');
      assert.ok(guide !== undefined);
      const guideText = readFileSync(guide.path, 'utf8');

      await runReadBefore(host, { id: 'skill_read', path: GUIDELINE_SKILL_PATH });
      assert.equal(state.pendingReads.has('skill_read'), true);
      await runAfter(host, {
        tool: 'read',
        id: 'skill_read',
        input: { path: GUIDELINE_SKILL_PATH },
        result: { content: skillText },
      });
      assert.equal(state.skillRead, true);
      assert.equal(state.skillReadAt, 0);

      await runReadBefore(host, {
        id: 'guide_numbered',
        path: guide.path,
      });
      const numbered = guideText
        .split('\n')
        .map((line, index) => `${index + 1}: ${line}`)
        .join('\n');
      await runAfter(host, {
        tool: 'read',
        id: 'guide_numbered',
        input: { path: guide.path },
        result: { content: [{ type: 'text', text: numbered }] },
      });
      assert.equal(state.languageGuidesRead.has(guide.path), true);

      const partialGuide = LANGUAGE_GUIDES[0];
      assert.ok(partialGuide !== undefined);
      const partialText = readFileSync(partialGuide.path, 'utf8');
      await runReadBefore(host, {
        id: 'partial_read',
        path: partialGuide.path,
        partial: true,
      });
      await runAfter(host, {
        tool: 'read',
        id: 'partial_read',
        input: { path: partialGuide.path },
        result: { content: partialText },
      });
      assert.equal(state.languageGuidesRead.size, 1);

      const secondGuide = LANGUAGE_GUIDES[1];
      assert.ok(secondGuide !== undefined);
      await runReadBefore(host, { id: 'error_read', path: secondGuide.path });
      await runAfter(host, {
        tool: 'read',
        id: 'error_read',
        status: 'error',
        result: { content: readFileSync(secondGuide.path, 'utf8') },
      });
      assert.equal(state.languageGuidesRead.has(secondGuide.path), false);

      await runReadBefore(host, { id: 'codemode_read', path: secondGuide.path });
      await runAfter(host, {
        tool: 'read',
        id: 'codemode_read',
        codemode: true,
        result: { content: readFileSync(secondGuide.path, 'utf8') },
      });
      assert.equal(state.languageGuidesRead.has(secondGuide.path), false);

      await runReadBefore(host, { id: 'mismatch_read', path: secondGuide.path });
      await runAfter(host, {
        tool: 'read',
        id: 'mismatch_read',
        result: { content: 'different text' },
      });
      assert.equal(state.languageGuidesRead.has(secondGuide.path), false);

      await runReadBefore(host, { id: 'untracked_read', path: join(root, 'file.ts') });
      await runAfter(host, {
        tool: 'read',
        id: 'untracked_read',
        result: { content: guideText },
      });
      assert.equal(state.languageGuidesRead.has(guide.path), true);
      assert.equal(state.languageGuidesRead.size, 1);

      await runAfter(host, {
        tool: 'read',
        id: 'unknown_read',
        result: { content: 'whatever' },
      });
      await runAfter(host, {
        tool: 'write',
        id: 'write_after',
        result: { content: 'ok' },
      });
    });
  });

  it('validates delivered guideline content and records all returned paths', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const sessions = createSessionRegistry(createGuidelineReadState);
      await registerGuidelineGuard(host.ctx, sessions);
      const state = sessions.get('ses_1');
      const guide = LANGUAGE_GUIDES[0];
      assert.ok(guide !== undefined);
      const delivered: GuidelinesToolResult = {
        content: [
          { type: 'text', text: 'first' },
          { type: 'text', text: 'second' },
        ],
        details: { paths: [GUIDELINE_SKILL_PATH, guide.path] },
      };

      state.pendingLoads.set('load_ok', delivered);
      await runAfter(host, {
        tool: GUIDELINES_TOOL_NAME,
        id: 'load_ok',
        result: {
          content: [
            { type: 'text', text: 'first' },
            { type: 'text', text: 'second' },
            { type: 'image' },
          ],
        },
      });
      assert.equal(state.skillRead, false);

      state.pendingLoads.set('load_ok', delivered);
      await runAfter(host, {
        tool: GUIDELINES_TOOL_NAME,
        id: 'load_ok',
        result: {
          content: [
            { type: 'text', text: 'first' },
            { type: 'text', text: 'second' },
          ],
        },
      });
      assert.equal(state.skillRead, true);
      assert.equal(state.languageGuidesRead.has(guide.path), true);
      assert.equal(state.pendingLoads.has('load_ok'), false);

      const invalidResults: unknown[] = [
        null,
        {},
        { content: 'not-array' },
        { content: [{ type: 'text', text: 'first' }] },
        { content: [undefined, { type: 'text', text: 'second' }] },
        {
          content: [
            { type: 'image', text: 'first' },
            { type: 'text', text: 'second' },
          ],
        },
        {
          content: [
            { type: 'text', text: 'different' },
            { type: 'text', text: 'second' },
          ],
        },
      ];
      resetGuidelineReadState(state);
      for (const [index, result] of invalidResults.entries()) {
        const id = `bad_${index}`;
        state.pendingLoads.set(id, delivered);
        await runAfter(host, {
          tool: GUIDELINES_TOOL_NAME,
          id,
          result,
        });
        assert.equal(state.pendingLoads.has(id), false, id);
        assert.equal(state.skillRead, false, id);
        assert.equal(state.languageGuidesRead.size, 0, id);
      }

      resetGuidelineReadState(state);
      state.pendingLoads.set('load_error', delivered);
      await runAfter(host, {
        tool: GUIDELINES_TOOL_NAME,
        id: 'load_error',
        status: 'error',
        result: {
          content: [
            { type: 'text', text: 'first' },
            { type: 'text', text: 'second' },
          ],
        },
      });
      assert.equal(state.skillRead, false);
      assert.equal(state.pendingLoads.has('load_error'), false);

      state.pendingLoads.set('load_codemode', delivered);
      await runAfter(host, {
        tool: GUIDELINES_TOOL_NAME,
        id: 'load_codemode',
        codemode: true,
        result: {
          content: [
            { type: 'text', text: 'first' },
            { type: 'text', text: 'second' },
          ],
        },
      });
      assert.equal(state.skillRead, false);

      await runAfter(host, {
        tool: GUIDELINES_TOOL_NAME,
        id: 'missing_load',
        result: { content: [] },
      });
      assert.equal(state.pendingLoads.size, 0);

      await runReadBefore(host, {
        id: 'read_truncated',
        path: GUIDELINE_SKILL_PATH,
      });
      await runAfter(host, {
        tool: 'read',
        id: 'read_truncated',
        result: {
          content: readFileSync(GUIDELINE_SKILL_PATH, 'utf8'),
          metadata: { truncated: true },
        },
      });
      assert.equal(state.skillRead, false);
    });
  });
});

function stateRecords(state: GuidelineReadState): void {
  assert.equal(state.skillRead, false);
  assert.equal(state.languageGuidesRead.size, 0);
}
