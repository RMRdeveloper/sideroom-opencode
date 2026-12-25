import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  type RulesSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import { createSessionEvents } from '../../shared/session-events.ts';
import {
  createFakeOpenCodeHost,
  type FakeOpenCodeHost,
} from '../../shared/test-harness.ts';
import {
  createRulesState,
  decideRules,
  registerRulesGuard,
  resetRulesState,
  rulesStatusSnapshot,
} from './guard.ts';
import { SEVERITY } from './catalog.ts';
import type { RuleViolation } from './model.ts';

function withTempDir(run: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-rules-guard-'));
  return (async () => {
    try {
      mkdirSync(join(root, 'src'), { recursive: true });
      await run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  })();
}

function settingsWith(overrides: Partial<RulesSettings> = {}): SideroomSettings {
  return {
    ...DEFAULT_SIDEROOM_SETTINGS,
    rules: {
      ...DEFAULT_SIDEROOM_SETTINGS.rules,
      ...overrides,
    },
  };
}

function violation(
  ruleId: RuleViolation['ruleId'],
  line = 1,
  severity: RuleViolation['severity'] = SEVERITY.block,
): RuleViolation {
  return {
    ruleId,
    severity,
    message: `[${ruleId}] message`,
    line,
  };
}

interface ToolCallOptions {
  readonly tool?: string;
  readonly id?: string;
  readonly sessionID?: string;
  readonly input?: Record<string, unknown>;
  readonly status?: 'completed' | 'error';
  readonly result?: { content?: string };
}

async function beforeTool(
  host: FakeOpenCodeHost,
  options: ToolCallOptions = {},
): Promise<void> {
  const {
    tool = 'write',
    id = 'call_1',
    sessionID = 'ses_1',
    input = { path: 'src/file.ts', content: 'export const value = 1;\n' },
  } = options;
  await host.runToolBefore({
    tool,
    codemode: false,
    sessionID: sessionID as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: id as never,
    input,
  } as never);
}

async function afterTool(
  host: FakeOpenCodeHost,
  options: ToolCallOptions = {},
): Promise<{ content?: string }> {
  const {
    tool = 'write',
    id = 'call_1',
    sessionID = 'ses_1',
    input = { path: 'src/file.ts' },
    status = 'completed',
    result = { content: 'ok' },
  } = options;
  const event = {
    tool,
    codemode: false,
    sessionID: sessionID as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: id as never,
    input,
    status,
    result,
  };
  await host.runToolAfter(event as never);
  return event.result;
}

async function prompt(
  host: FakeOpenCodeHost,
  sessionID = 'ses_1',
): Promise<void> {
  await host.runSessionHook('prompt', {
    sessionID: sessionID as never,
  } as never);
}

describe('rules state and decisions', () => {
  it('creates, snapshots, and resets rule state', () => {
    const state = createRulesState();
    assert.equal(state.breakers.size, 0);
    assert.equal(state.degradedRules.size, 0);
    assert.equal(state.openNotes.size, 0);
    assert.equal(state.pendingWarnings.size, 0);
    assert.equal(state.pendingPaths.size, 0);
    assert.deepEqual(rulesStatusSnapshot(state), {
      degradedRules: [],
      openNotes: [],
    });

    state.breakers.set('explicit-any', { blocks: 2, clean: 1 });
    state.degradedRules.add('explicit-any');
    state.degradedRules.add('comments');
    state.openNotes.set('src/a.ts', new Set(['comments', 'debug-artifacts']));
    state.openNotes.set('src/empty.ts', new Set());
    state.pendingWarnings.set('call_1', []);
    state.pendingPaths.set('call_1', ['src/a.ts']);
    assert.deepEqual(rulesStatusSnapshot(state), {
      degradedRules: ['Explicit any', 'Comments'],
      openNotes: [
        { target: 'src/a.ts', rules: ['Comments', 'Debug artifacts'] },
      ],
    });
    resetRulesState(state);
    assert.equal(state.breakers.size, 0);
    assert.equal(state.degradedRules.size, 0);
    assert.equal(state.openNotes.size, 0);
    assert.equal(state.pendingWarnings.size, 0);
    assert.equal(state.pendingPaths.size, 0);
  });

  it('assigns blocking, notes, hints, and degraded severities by rules bucket', () => {
    const state = createRulesState();
    assert.deepEqual(
      decideRules(state, [
        violation('explicit-any'),
        violation('comments', 2, SEVERITY.warn),
        violation('clear-names', 3, SEVERITY.hint),
      ]),
      {
        blocking: [
          {
            ...violation('explicit-any'),
            severity: SEVERITY.block,
          },
        ],
        warnings: [
          {
            ...violation('comments', 2, SEVERITY.warn),
            severity: SEVERITY.warn,
          },
          {
            ...violation('clear-names', 3, SEVERITY.hint),
            severity: SEVERITY.hint,
          },
        ],
        degradedRules: [],
        note: undefined,
      },
    );

    const custom = settingsWith({
      blocking: ['comments'],
      notes: ['comments', 'debug-artifacts'],
      hints: ['comments', 'debug-artifacts', 'clear-names'],
    }).rules;
    assert.deepEqual(
      decideRules(state, [violation('comments')], custom).blocking,
      [{ ...violation('comments'), severity: SEVERITY.block }],
    );
    assert.deepEqual(
      decideRules(
        state,
        [violation('debug-artifacts')],
        settingsWith({
          blocking: [],
          notes: ['debug-artifacts'],
          hints: ['debug-artifacts'],
        }).rules,
      ).warnings,
      [{ ...violation('debug-artifacts'), severity: SEVERITY.warn }],
    );
    assert.deepEqual(
      decideRules(
        state,
        [violation('clear-names')],
        settingsWith({
          blocking: [],
          notes: [],
          hints: ['clear-names'],
        }).rules,
      ).warnings,
      [{ ...violation('clear-names'), severity: SEVERITY.hint }],
    );
    assert.deepEqual(
      decideRules(
        state,
        [violation('explicit-any')],
        settingsWith({ blocking: [], notes: [], hints: [] }).rules,
      ),
      {
        blocking: [],
        warnings: [],
        degradedRules: [],
        note: undefined,
      },
    );
  });

  it('degrades blocking rules at threshold and deduplicates degraded rule ids', () => {
    const state = createRulesState();
    const settings = settingsWith({ degradeAfter: 2 }).rules;
    assert.equal(decideRules(state, [violation('explicit-any')], settings).blocking.length, 1);

    state.breakers.set('explicit-any', { blocks: 2, clean: 0 });
    const degraded = decideRules(
      state,
      [violation('explicit-any', 1), violation('explicit-any', 2)],
      settings,
    );
    assert.equal(degraded.blocking.length, 0);
    assert.equal(degraded.warnings.length, 2);
    assert.deepEqual(degraded.degradedRules, ['explicit-any']);
    assert.equal(degraded.warnings[0]?.severity, SEVERITY.block);

    state.breakers.set('comments', { blocks: 99, clean: 0 });
    const warning = decideRules(
      state,
      [violation('comments', 1, SEVERITY.warn)],
      settings,
    );
    assert.deepEqual(warning.warnings, [
      { ...violation('comments', 1, SEVERITY.warn), severity: SEVERITY.warn },
    ]);
    assert.deepEqual(warning.degradedRules, []);

    const zeroThreshold = decideRules(
      createRulesState(),
      [violation('explicit-any')],
      settingsWith({ degradeAfter: 0 }).rules,
    );
    assert.equal(zeroThreshold.blocking.length, 0);
    assert.deepEqual(zeroThreshold.degradedRules, ['explicit-any']);
  });
});

describe('rules guard hooks', () => {
  it('resets state on prompt and compaction unless session is running or has no id', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const sessionEvents = createSessionEvents(host.ctx);
      let running = false;
      try {
        await registerRulesGuard(host.ctx, bus, {
          loadSettings: () => settingsWith(),
          isSessionRunning: () => running,
          sessionEvents,
        });
        assert.deepEqual(bus.readRulesStatus('missing'), {
          degradedRules: [],
          openNotes: [],
        });

        const warningInput = {
          path: 'src/warn.ts',
          content: 'console.log("debug");\n',
        };
        await beforeTool(host, { id: 'warn_1', input: warningInput });
        await afterTool(host, { id: 'warn_1', input: warningInput });
        assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);

        running = true;
        await prompt(host);
        assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);
        running = false;
        await prompt(host);
        assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);

        await beforeTool(host, { id: 'warn_2', input: warningInput });
        await afterTool(host, { id: 'warn_2', input: warningInput });
        host.emitHostEvent('session.compaction.ended', {});
        await host.flushEvents();
        assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);
        host.emitHostEvent('session.compaction.ended', { sessionID: 'ses_1' });
        await host.flushEvents();
        assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);

        for (const eventType of [
          'session.forked',
          'session.revert.staged',
          'session.revert.committed',
          'session.revert.cleared',
          'session.deleted',
        ]) {
          await beforeTool(host, { id: `warn_${eventType}`, input: warningInput });
          await afterTool(host, { id: `warn_${eventType}`, input: warningInput });
          assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);
          host.emitHostEvent(eventType, {});
          host.emitHostEvent(eventType, { sessionID: 'ses_1' });
          await host.flushEvents();
          assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);
        }
      } finally {
        sessionEvents.dispose();
      }
    });
  });

  it('appends warnings and hints, filters open notes by severity, and clears notes on clean writes', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith(),
      });

      const mixedInput = {
        path: 'src/mixed.ts',
        content: 'const temp = 1;\nconsole.log("debug");\n',
      };
      await beforeTool(host, { id: 'mixed', input: mixedInput });
      const mixedResult = await afterTool(host, { id: 'mixed', input: mixedInput });
      assert.match(mixedResult.content ?? '', /Sideroom rules found these in src\/mixed\.ts/);
      assert.match(mixedResult.content ?? '', /\[clear-names\]/);
      assert.match(mixedResult.content ?? '', /\[debug-artifacts\]/);
      assert.deepEqual(
        bus.readRulesStatus('ses_1')?.openNotes.map((note) => note.rules),
        [['Debug artifacts']],
      );

      const cleanInput = {
        path: 'src/mixed.ts',
        content: 'export const value = 1;\n',
      };
      await beforeTool(host, { id: 'clean', input: cleanInput });
      const cleanResult = await afterTool(host, { id: 'clean', input: cleanInput });
      assert.equal(cleanResult.content, 'ok');
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);

      await beforeTool(host, { id: 'failed', input: mixedInput });
      const failedResult = await afterTool(host, {
        id: 'failed',
        input: mixedInput,
        status: 'error',
      });
      assert.equal(failedResult.content, 'ok');
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);

      await beforeTool(host, { tool: 'read', id: 'read_1', input: { path: 'src/mixed.ts' } });
      const readResult = await afterTool(host, {
        tool: 'read',
        id: 'read_1',
        input: { path: 'src/mixed.ts' },
      });
      assert.equal(readResult.content, 'ok');
    });
  });

  it('tracks hints without degrading and resets blocking breakers with resetAfter', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            blocking: ['explicit-any'],
            notes: ['comments'],
            hints: ['clear-names'],
            degradeAfter: 1,
            resetAfter: 1,
          }),
      });

      const anyInput = { path: 'src/any.ts', content: 'const value: any = 1;\n' };
      await assert.rejects(
        () => beforeTool(host, { id: 'any_1', input: anyInput }),
        /explicit-any/i,
      );
      await beforeTool(host, { id: 'any_2', input: anyInput });
      const degradedResult = await afterTool(host, { id: 'any_2', input: anyInput });
      assert.match(degradedResult.content ?? '', /\[explicit-any\]/);
      assert.deepEqual(bus.readRulesStatus('ses_1')?.degradedRules, ['Explicit any']);

      const commentInput = { path: 'src/comment.ts', content: '// TODO: fix\n' };
      await beforeTool(host, { id: 'comment', input: commentInput });
      await afterTool(host, { id: 'comment', input: commentInput });
      await assert.rejects(
        () => beforeTool(host, { id: 'any_3', input: anyInput }),
        /explicit-any/i,
      );

      await beforeTool(host, { id: 'any_4', input: anyInput });
      await afterTool(host, { id: 'any_4', input: anyInput });
      await beforeTool(host, {
        tool: 'patch',
        id: 'delete_no_reset',
        input: {
          patchText:
            '*** Begin Patch\n*** Delete File: src/removed.ts\n*** End Patch',
        },
      });
      await beforeTool(host, { id: 'any_still_degraded', input: anyInput });
      await afterTool(host, { id: 'any_still_degraded', input: anyInput });

      const cleanInput = { path: 'src/clean.ts', content: 'export const safe = 1;\n' };
      await beforeTool(host, { id: 'clean_reset', input: cleanInput });
      await afterTool(host, { id: 'clean_reset', input: cleanInput });
      await assert.rejects(
        () => beforeTool(host, { id: 'any_5', input: anyInput }),
        /explicit-any/i,
      );

      const hintInput = { path: 'src/hint.ts', content: 'const temp = 1;\n' };
      await beforeTool(host, { id: 'hint', input: hintInput });
      const hintResult = await afterTool(host, { id: 'hint', input: hintInput });
      assert.match(hintResult.content ?? '', /\[clear-names\]/);
      assert.equal(
        bus
          .readRulesStatus('ses_1')
          ?.openNotes.some((note) => note.target === 'src/hint.ts'),
        false,
      );
    });
  });

  it('blocks contextual violations in test files and respects testFile detection', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            blocking: [],
            notes: ['focused-tests', 'comments', 'debug-artifacts'],
            hints: [],
          }),
      });

      const focused = { path: 'src/app.test.ts', content: "it.only('case', () => {});\n" };
      await beforeTool(host, { id: 'focused_test', input: focused });
      const focusedResult = await afterTool(host, {
        id: 'focused_test',
        input: focused,
      });
      assert.match(focusedResult.content ?? '', /\[focused-tests\]/);

      const focusedSource = { path: 'src/app.ts', content: "it.only('case', () => {});\n" };
      await beforeTool(host, { id: 'focused_source', input: focusedSource });
      const sourceResult = await afterTool(host, {
        id: 'focused_source',
        input: focusedSource,
      });
      assert.equal(sourceResult.content, 'ok');
    });
  });

  it('handles exact, multi-match, fuzzy, and CRLF edits', async () => {
    await withTempDir(async (root) => {
      const target = join(root, 'src', 'edits.ts');
      writeFileSync(
        target,
        'export function f(ok: boolean) {\r\n  return 1;\r\n}\r\n',
      );
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith({ degradeAfter: 99 }),
      });
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'crlf_edit',
            input: {
              path: 'src/edits.ts',
              oldString: 'export function f(ok: boolean) {\r\n  return 1;\r\n}\r\n',
              newString:
                'export function f(ok: boolean) {\r\n  if (ok) return 0;\r\n  return 1;\r\n}\r\n',
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const a = 1;\nconst a = 2;\n');
      await beforeTool(host, {
        tool: 'edit',
        id: 'multi_blocked',
        input: {
          path: 'src/edits.ts',
          oldString: 'const a =',
          newString: 'if (ok) return 1;\nconst a =',
          replaceAll: false,
        },
      });
      const uncertainResult = await afterTool(host, {
        tool: 'edit',
        id: 'multi_blocked',
        input: { path: 'src/edits.ts' },
      });
      assert.match(uncertainResult.content ?? '', /could not be checked/);

      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'multi_allowed',
            input: {
              path: 'src/edits.ts',
              oldString: 'const a =',
              newString: 'if (ok) return 1;\nconst a =',
              replaceAll: true,
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const msg = “don’t”;\nconst value = 1;\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'fuzzy_quotes',
            input: {
              path: 'src/edits.ts',
              oldString: "const msg = \"don't\";",
              newString: "const msg = \"don't\";\nif (ok) return 1;",
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const a = 1;\nconst b = 2;\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'fuzzy_multiline',
            input: {
              path: 'src/edits.ts',
              oldString: 'const b = 2;\n',
              newString: 'if (ok) return 2;\n',
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const a = 1;\nconst b = 2;');
      await beforeTool(host, {
        tool: 'edit',
        id: 'missing_newline',
        input: {
          path: 'src/edits.ts',
          oldString: 'const b = 2;\n',
          newString: 'if (ok) return 2;\n',
        },
      });
      const missingNewlineResult = await afterTool(host, {
        tool: 'edit',
        id: 'missing_newline',
        input: { path: 'src/edits.ts' },
      });
      assert.match(missingNewlineResult.content ?? '', /could not be checked/);

      await beforeTool(host, {
        tool: 'edit',
        id: 'empty_old',
        input: { path: 'src/edits.ts', oldString: '', newString: 'value' },
      });
      const emptyOldResult = await afterTool(host, {
        tool: 'edit',
        id: 'empty_old',
        input: { path: 'src/edits.ts' },
      });
      assert.match(emptyOldResult.content ?? '', /could not be checked/);

      await beforeTool(host, {
        tool: 'edit',
        id: 'missing_old',
        input: {
          path: 'src/edits.ts',
          oldString: 'const z = 9;',
          newString: 'if (ok) return 0;',
        },
      });
      const missingOldResult = await afterTool(host, {
        tool: 'edit',
        id: 'missing_old',
        input: { path: 'src/edits.ts' },
      });
      assert.match(missingOldResult.content ?? '', /could not be checked/);

      writeFileSync(target, 'const a = 1;   \nconst b = 2;\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'trimmed_match',
            input: {
              path: 'src/edits.ts',
              oldString: 'const a = 1;\n',
              newString: 'const a = 1;\nif (ok) return 0;\n',
            },
          }),
        /braced-conditionals/i,
      );
    });
  });

  it('handles patches, missing files, existing content, and deletes', async () => {
    await withTempDir(async (root) => {
      writeFileSync(
        join(root, 'src', 'existing.ts'),
        'export function f(ok: boolean) {\n  return 1;\n}\n',
      );
      writeFileSync(
        join(root, 'src', 'same.ts'),
        'export function f(ok: boolean) {\n  if (ok) return 1;\n  return 0;\n}\n',
      );
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith(),
      });

      const sameInput = {
        path: 'src/same.ts',
        content:
          'export function f(ok: boolean) {\n  if (ok) return 1;\n  return 0;\n}\n',
      };
      await beforeTool(host, { id: 'same', input: sameInput });
      const sameResult = await afterTool(host, { id: 'same', input: sameInput });
      assert.equal(sameResult.content, 'ok');

      const addPatch = [
        '*** Begin Patch',
        '*** Update File: src/missing.ts',
        '@@',
        '+if (ok) return 1;',
        '*** End Patch',
      ].join('\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'patch',
            id: 'missing_patch',
            input: { patchText: addPatch },
          }),
        /braced-conditionals/i,
      );

      const warningMissingPatch = [
        '*** Begin Patch',
        '*** Update File: src/warn-missing.ts',
        '@@',
        '+console.log("debug");',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, {
        tool: 'patch',
        id: 'warn_missing_patch',
        input: { patchText: warningMissingPatch },
      });
      const warnMissingResult = await afterTool(host, {
        tool: 'patch',
        id: 'warn_missing_patch',
        input: { patchText: warningMissingPatch },
      });
      assert.match(warnMissingResult.content ?? '', /\[debug-artifacts\]/);
      assert.match(warnMissingResult.content ?? '', /could not be checked/);

      const failedHunkPatch = [
        '*** Begin Patch',
        '*** Update File: src/existing.ts',
        '@@',
        '-missing line',
        '+console.log("debug");',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, {
        tool: 'patch',
        id: 'failed_hunk',
        input: { patchText: failedHunkPatch },
      });
      const failedHunkResult = await afterTool(host, {
        tool: 'patch',
        id: 'failed_hunk',
        input: { patchText: failedHunkPatch },
      });
      assert.match(failedHunkResult.content ?? '', /\[debug-artifacts\]/);
      assert.match(failedHunkResult.content ?? '', /could not be checked/);

      const deletePatch = [
        '*** Begin Patch',
        '*** Delete File: src/gone.ts',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, {
        tool: 'patch',
        id: 'delete',
        input: { patchText: deletePatch },
      });
      const deleteResult = await afterTool(host, {
        tool: 'patch',
        id: 'delete',
        input: { patchText: deletePatch },
      });
      assert.equal(deleteResult.content, 'ok');

      const movePatch = [
        '*** Begin Patch',
        '*** Update File: src/existing.ts',
        '*** Move to: src/moved-clean.ts',
        '@@',
        ' export function f(ok: boolean) {',
        '-  return 1;',
        '+  return 2;',
        ' }',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, {
        tool: 'patch',
        id: 'move_clean',
        input: { patchText: movePatch },
      });
      const moveResult = await afterTool(host, {
        tool: 'patch',
        id: 'move_clean',
        input: { patchText: movePatch },
      });
      assert.equal(moveResult.content, 'ok');
    });
  });

  it('resets state on prompt when no running-session check is configured', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith(),
      });
      const warningInput = {
        path: 'src/warn.ts',
        content: 'console.log("debug");\n',
      };
      await beforeTool(host, { id: 'warn_default', input: warningInput });
      await afterTool(host, { id: 'warn_default', input: warningInput });
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 1);
      await prompt(host);
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);
    });
  });

  it('handles fuzzy edits at file boundaries, CRLF, and unicode punctuation', async () => {
    await withTempDir(async (root) => {
      const target = join(root, 'src', 'fuzzy.ts');
      writeFileSync(target, 'const a = 1;   \nconst b = 2;   ');
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith(),
      });

      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'whole_fuzzy',
            input: {
              path: 'src/fuzzy.ts',
              oldString: 'const a = 1;\nconst b = 2;',
              newString: 'if (ok) return 1;\nconst b = 2;',
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const msg = “hi”;\r\nconst value = 1;\r\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'crlf_fuzzy',
            input: {
              path: 'src/fuzzy.ts',
              oldString: 'const msg = "hi";\r\nconst value = 1;\r\n',
              newString: 'if (ok) return 1;\r\nconst value = 1;\r\n',
            },
          }),
        /braced-conditionals/i,
      );

      writeFileSync(target, 'const msg = ‘a–b’;\u00A0\nconst value = 1;\n');
      await assert.rejects(
        () =>
          beforeTool(host, {
            tool: 'edit',
            id: 'unicode_fuzzy',
            input: {
              path: 'src/fuzzy.ts',
              oldString: "const msg = 'a-b';\n",
              newString: "const msg = 'a-b';\nif (ok) return 1;\n",
            },
          }),
        /braced-conditionals/i,
      );
    });
  });

  it('handles delete operations and unknown after events without changing state', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerRulesGuard(host.ctx, bus, {
        loadSettings: () => settingsWith(),
      });

      await beforeTool(host, {
        tool: 'patch',
        id: 'delete',
        input: {
          patchText:
            '*** Begin Patch\n*** Delete File: src/none.ts\n*** End Patch',
        },
      });
      await afterTool(host, {
        tool: 'patch',
        id: 'delete',
        input: { patchText: 'delete' },
      });
      await afterTool(host, {
        tool: 'write',
        id: 'unknown',
        input: { path: 'src/unknown.ts', content: 'x' },
      });
      await beforeTool(host, {
        tool: 'write',
        id: 'bad',
        input: { path: 'src/bad.ts', content: 42 },
      });
      await afterTool(host, {
        tool: 'write',
        id: 'bad',
        input: { path: 'src/bad.ts' },
      });
      assert.equal(bus.readRulesStatus('ses_1')?.openNotes.length, 0);
    });
  });
});
