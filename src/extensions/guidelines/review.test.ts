import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { RulesStatus } from '../../shared/bus.ts';
import { createSideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  type ReviewSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import { createSessionEvents } from '../../shared/session-events.ts';
import {
  createFakeOpenCodeHost,
  type FakeOpenCodeHost,
} from '../../shared/test-harness.ts';
import {
  clearPendingReview,
  collectReviewSignals,
  createReviewState,
  markReviewSteered,
  pendingReviewSteer,
  registerReviewGuard,
  resetReviewTurn,
  REVIEW_NOTES_STEER,
  REVIEW_STEER,
  shouldFireCodeReview,
  WORKFLOW_REVIEW_STEER,
  type ReviewSignals,
  type ReviewState,
} from './review.ts';

function withTempDir(run: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-review-'));
  return (async () => {
    try {
      mkdirSync(join(root, 'src'), { recursive: true });
      await run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  })();
}

function settingsWith(
  overrides: Partial<ReviewSettings> = {},
): SideroomSettings {
  return {
    ...DEFAULT_SIDEROOM_SETTINGS,
    review: {
      ...DEFAULT_SIDEROOM_SETTINGS.review,
      ...overrides,
    },
  };
}

function stateWith(overrides: Partial<ReviewState> = {}): ReviewState {
  return Object.assign(createReviewState(), overrides);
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
    input = { path: 'src/file.ts', content: 'export const x = 1;\n' },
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
): Promise<void> {
  const {
    tool = 'write',
    id = 'call_1',
    sessionID = 'ses_1',
    input = { path: 'src/file.ts' },
    status = 'completed',
    result = { content: 'ok' },
  } = options;
  await host.runToolAfter({
    tool,
    codemode: false,
    sessionID: sessionID as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: id as never,
    input,
    status,
    result,
  } as never);
}

async function mutateWrite(
  host: FakeOpenCodeHost,
  options: ToolCallOptions = {},
): Promise<void> {
  await beforeTool(host, options);
  await afterTool(host, options);
}

async function prompt(
  host: FakeOpenCodeHost,
  sessionID = 'ses_1',
): Promise<void> {
  await host.runSessionHook('prompt', {
    sessionID: sessionID as never,
  } as never);
}

describe('review state helpers', () => {
  it('creates and resets every review state field', () => {
    const fresh = createReviewState();
    assert.deepEqual(fresh, {
      mutated: false,
      mutatedCode: false,
      mutatedSinceReview: false,
      mutatedCodeSinceReview: false,
      mutatedTest: false,
      addedSourceLines: 0,
      steeredThisTurn: false,
      notesSteeredThisTurn: false,
      reviewPasses: 0,
      changedFiles: new Set(),
      sourceFiles: new Set(),
      notes: [],
    });
    const state = stateWith({
      mutated: true,
      mutatedCode: true,
      mutatedSinceReview: true,
      mutatedCodeSinceReview: true,
      mutatedTest: true,
      addedSourceLines: 7,
      steeredThisTurn: true,
      notesSteeredThisTurn: true,
      reviewPasses: 2,
      changedFiles: new Set(['a.ts']),
      sourceFiles: new Set(['a.ts']),
      notes: ['n'],
    });
    resetReviewTurn(state);
    assert.deepEqual(state, createReviewState());
  });

  it('exposes non-empty review steer instructions with distinct purposes', () => {
    assert.ok(REVIEW_STEER.includes('loaded Sideroom language guide'));
    assert.ok(WORKFLOW_REVIEW_STEER.includes('semantic notes'));
    assert.ok(REVIEW_NOTES_STEER.includes('More semantic notes'));
  });

  it('selects review, workflow, retry, and notes steers with limits', () => {
    const defaults = createReviewState();
    assert.equal(pendingReviewSteer(defaults), undefined);

    assert.equal(
      pendingReviewSteer(stateWith({ mutatedCode: true })),
      REVIEW_STEER,
    );
    assert.equal(
      pendingReviewSteer(stateWith({ mutatedCode: false, notes: ['a'] })),
      `${WORKFLOW_REVIEW_STEER}\n\na`,
    );
    assert.equal(
      pendingReviewSteer(stateWith({ mutatedCode: true }), 2, ['extra']),
      `${REVIEW_STEER}\n\nextra`,
    );
    assert.equal(
      pendingReviewSteer(
        stateWith({ mutatedCode: true, notes: ['one', 'two'] }),
        2,
        ['three'],
      ),
      `${REVIEW_STEER}\n\none\n\ntwo\n\nthree`,
    );

    assert.equal(
      pendingReviewSteer(
        stateWith({
          steeredThisTurn: true,
          mutatedCodeSinceReview: true,
          reviewPasses: 1,
        }),
        1,
      ),
      undefined,
    );
    assert.equal(
      pendingReviewSteer(
        stateWith({
          steeredThisTurn: true,
          mutatedCodeSinceReview: true,
          reviewPasses: 0,
        }),
        0,
      ),
      undefined,
    );
    assert.equal(
      pendingReviewSteer(
        stateWith({
          steeredThisTurn: true,
          mutatedCodeSinceReview: true,
          reviewPasses: 1,
          notes: ['retry note'],
        }),
        1,
      ),
      `${WORKFLOW_REVIEW_STEER}\n\nretry note`,
    );

    const workflowNotes = stateWith({
      steeredThisTurn: true,
      notesSteeredThisTurn: false,
      mutatedCode: false,
      notes: ['late'],
    });
    assert.equal(
      pendingReviewSteer(workflowNotes),
      `${WORKFLOW_REVIEW_STEER}\n\nlate`,
    );
    workflowNotes.mutatedCode = true;
    assert.equal(
      pendingReviewSteer(workflowNotes),
      `${REVIEW_NOTES_STEER}\n\nlate`,
    );
    workflowNotes.notesSteeredThisTurn = true;
    assert.equal(pendingReviewSteer(workflowNotes), undefined);
  });

  it('markReviewSteered increments passes, resets turn work, and tracks notes delivery', () => {
    const state = stateWith({
      steeredThisTurn: false,
      mutatedSinceReview: true,
      mutatedCode: true,
      mutatedCodeSinceReview: true,
      mutatedTest: true,
      addedSourceLines: 9,
      changedFiles: new Set(['a.ts']),
      sourceFiles: new Set(['a.ts']),
      notes: ['n'],
    });
    markReviewSteered(state);
    assert.equal(state.reviewPasses, 1);
    assert.equal(state.steeredThisTurn, true);
    assert.equal(state.notesSteeredThisTurn, false);
    assert.equal(state.mutatedSinceReview, false);
    assert.equal(state.mutatedCodeSinceReview, false);
    assert.equal(state.mutatedTest, false);
    assert.equal(state.addedSourceLines, 0);
    assert.equal(state.mutatedCode, true);
    assert.equal(state.changedFiles.size, 0);
    assert.equal(state.sourceFiles.size, 0);
    assert.deepEqual(state.notes, []);

    markReviewSteered(state, { countPass: false });
    assert.equal(state.reviewPasses, 1);
    assert.equal(state.notesSteeredThisTurn, true);

    const mutatedAgain = stateWith({
      steeredThisTurn: true,
      mutatedSinceReview: true,
    });
    markReviewSteered(mutatedAgain);
    assert.equal(mutatedAgain.notesSteeredThisTurn, false);
    assert.equal(mutatedAgain.reviewPasses, 1);

    const beforeFirstSteer = stateWith({
      mutated: true,
      mutatedCode: true,
      mutatedSinceReview: true,
      mutatedCodeSinceReview: true,
      mutatedTest: true,
      addedSourceLines: 5,
      changedFiles: new Set(['src/a.ts']),
      sourceFiles: new Set(['src/a.ts']),
      notes: ['n'],
    });
    clearPendingReview(beforeFirstSteer);
    assert.equal(beforeFirstSteer.mutated, false);
    assert.equal(beforeFirstSteer.mutatedCode, false);
    assert.equal(beforeFirstSteer.mutatedSinceReview, false);
    assert.equal(beforeFirstSteer.mutatedCodeSinceReview, false);
    assert.equal(beforeFirstSteer.mutatedTest, false);
    assert.equal(beforeFirstSteer.addedSourceLines, 0);
    assert.equal(beforeFirstSteer.changedFiles.size, 0);
    assert.equal(beforeFirstSteer.sourceFiles.size, 0);
    assert.deepEqual(beforeFirstSteer.notes, []);
    assert.equal(beforeFirstSteer.reviewPasses, 0);
    assert.equal(beforeFirstSteer.steeredThisTurn, false);

    const afterFirstSteer = stateWith({
      steeredThisTurn: true,
      reviewPasses: 1,
      mutated: true,
      mutatedCode: true,
      mutatedSinceReview: true,
      mutatedCodeSinceReview: true,
      addedSourceLines: 4,
      changedFiles: new Set(['src/b.ts']),
      sourceFiles: new Set(['src/b.ts']),
    });
    clearPendingReview(afterFirstSteer);
    assert.equal(afterFirstSteer.mutated, true);
    assert.equal(afterFirstSteer.mutatedCode, true);
    assert.equal(afterFirstSteer.mutatedSinceReview, false);
    assert.equal(afterFirstSteer.mutatedCodeSinceReview, false);
    assert.equal(afterFirstSteer.addedSourceLines, 0);
    assert.equal(afterFirstSteer.changedFiles.size, 0);
    assert.equal(afterFirstSteer.sourceFiles.size, 0);
    assert.equal(afterFirstSteer.reviewPasses, 1);
  });

  it('collects rule, test, and diff signals at exact thresholds', () => {
    const reviewSettings = DEFAULT_SIDEROOM_SETTINGS.review;
    const baseState = stateWith({
      sourceFiles: new Set(['src/a.ts']),
      addedSourceLines: 15,
    });
    const base = collectReviewSignals({
      state: baseState,
      hasTests: true,
      rulesStatus: { degradedRules: [], openNotes: [] },
      hasJevNotes: false,
      settings: reviewSettings,
    });
    assert.deepEqual(base, {
      hasActionableRuleIssues: false,
      hasJevNotes: false,
      missingTestsForNonTrivialSource: true,
      largeDiffWithoutJev: false,
    });
    assert.equal(
      collectReviewSignals({
        state: stateWith({
          sourceFiles: new Set(['src/a.ts']),
          addedSourceLines: 15,
        }),
        rulesStatus: undefined,
        hasJevNotes: false,
        settings: reviewSettings,
      }).missingTestsForNonTrivialSource,
      false,
    );

    const degraded = collectReviewSignals({
      state: stateWith(),
      hasTests: false,
      rulesStatus: { degradedRules: ['rules'], openNotes: [] },
      hasJevNotes: true,
      settings: reviewSettings,
    });
    assert.equal(degraded.hasActionableRuleIssues, true);
    assert.equal(degraded.hasJevNotes, true);
    assert.equal(degraded.missingTestsForNonTrivialSource, false);

    const open = collectReviewSignals({
      state: stateWith(),
      rulesStatus: {
        degradedRules: [],
        openNotes: [{ target: 'a.ts', rules: ['comments'] }],
      },
      hasJevNotes: false,
      settings: reviewSettings,
    });
    assert.equal(open.hasActionableRuleIssues, true);

    const missingCases: Array<[Partial<ReviewState>, boolean, Partial<ReviewSettings>, boolean]> = [
      [{}, true, {}, false],
      [{ sourceFiles: new Set<string>(), addedSourceLines: 99 }, true, {}, false],
      [{ sourceFiles: new Set(['a.ts']), addedSourceLines: 14 }, true, {}, false],
      [{ sourceFiles: new Set(['a.ts']), addedSourceLines: 15 }, false, {}, false],
      [{ sourceFiles: new Set(['a.ts']), addedSourceLines: 15, mutatedTest: true }, true, {}, false],
      [{ sourceFiles: new Set(['a.ts']), addedSourceLines: 15 }, true, { nonTrivialSourceLines: 0 }, false],
    ];
    for (const [statePatch, hasTests, settingsPatch, expected] of missingCases) {
      const signals = collectReviewSignals({
        state: stateWith(statePatch),
        hasTests,
        rulesStatus: undefined,
        hasJevNotes: false,
        settings: { ...reviewSettings, ...settingsPatch },
      });
      assert.equal(
        signals.missingTestsForNonTrivialSource,
        expected,
        JSON.stringify({ statePatch, hasTests, settingsPatch }),
      );
    }

    const fileLimit = collectReviewSignals({
      state: stateWith({
        sourceFiles: new Set(['a.ts', 'b.ts']),
        addedSourceLines: 0,
      }),
      rulesStatus: undefined,
      hasJevNotes: false,
      settings: { ...reviewSettings, unreviewedDiffFiles: 2, nonTrivialSourceLines: 0 },
    });
    assert.equal(fileLimit.largeDiffWithoutJev, true);
    assert.equal(
      collectReviewSignals({
        state: stateWith({
          sourceFiles: new Set(['a.ts', 'b.ts']),
          addedSourceLines: 0,
        }),
        rulesStatus: undefined,
        hasJevNotes: true,
        settings: { ...reviewSettings, unreviewedDiffFiles: 2, nonTrivialSourceLines: 0 },
      }).largeDiffWithoutJev,
      false,
    );
    assert.equal(
      collectReviewSignals({
        state: stateWith({
          sourceFiles: new Set(['a.ts', 'b.ts']),
          addedSourceLines: 0,
        }),
        rulesStatus: undefined,
        hasJevNotes: false,
        semanticReviewed: true,
        settings: { ...reviewSettings, unreviewedDiffFiles: 2, nonTrivialSourceLines: 0 },
      }).largeDiffWithoutJev,
      false,
    );

    const lineLimitCases: Array<[number, number, boolean]> = [
      [10, 10, true],
      [10, 9, false],
      [0, 100, false],
    ];
    for (const [limit, added, expected] of lineLimitCases) {
      const signals = collectReviewSignals({
        state: stateWith({
          sourceFiles: new Set(['a.ts']),
          addedSourceLines: added,
        }),
        rulesStatus: undefined,
        hasJevNotes: false,
        settings: {
          ...reviewSettings,
          nonTrivialSourceLines: 0,
          unreviewedDiffFiles: 0,
          unreviewedDiffLines: limit,
        },
      });
      assert.equal(signals.largeDiffWithoutJev, expected, `${limit}:${added}`);
    }
  });

  it('fires code review unless verification is complete or a signal needs attention', () => {
    const silent: ReviewSignals = {
      hasActionableRuleIssues: false,
      hasJevNotes: false,
      missingTestsForNonTrivialSource: false,
      largeDiffWithoutJev: false,
    };
    assert.equal(shouldFireCodeReview(silent, { ...DEFAULT_SIDEROOM_SETTINGS.review, skipWhenVerified: false }), true);
    assert.equal(shouldFireCodeReview(silent, { ...DEFAULT_SIDEROOM_SETTINGS.review, skipWhenVerified: true }), false);
    const signalNames: Array<keyof ReviewSignals> = [
      'hasActionableRuleIssues',
      'hasJevNotes',
      'missingTestsForNonTrivialSource',
      'largeDiffWithoutJev',
    ];
    for (const name of signalNames) {
      assert.equal(
        shouldFireCodeReview(
          { ...silent, [name]: true },
          { ...DEFAULT_SIDEROOM_SETTINGS.review, skipWhenVerified: true },
        ),
        true,
        name,
      );
    }
  });
});

describe('review guard hooks', () => {
  it('uses default options, ignores orphaned after hooks, and reviews a large diff', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus);
      await afterTool(host, {
        id: 'orphan_write',
        input: { path: 'src/orphan.ts' },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 0);

      for (let index = 1; index <= 3; index += 1) {
        const path = `src/default${String(index)}.ts`;
        const content = `export const value${String(index)} = ${String(index)};\n`;
        await beforeTool(host, { id: `default_${String(index)}`, input: { path, content } });
        await afterTool(host, { id: `default_${String(index)}`, input: { path } });
      }
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
      const text = host.syntheticCalls[0]?.text ?? '';
      assert.ok(text.startsWith(REVIEW_STEER));
      assert.match(
        text,
        /Changed files this turn: `src\/default1\.ts`, `src\/default2\.ts`, `src\/default3\.ts`\./,
      );
      assert.match(text, /several source files or many lines/);
    });
  });

  it('tracks mutations and formats files, rules, missing tests, and large diffs', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const rulesStatus: RulesStatus = {
        degradedRules: ['braced-conditionals'],
        openNotes: [
          { target: 'src/z.ts', rules: ['comments', 'comments', 'comments'] },
          { target: 'src/a.ts', rules: ['debug-artifacts'] },
        ],
      };
      bus.registerRulesStatusProvider(() => rulesStatus);
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            nonTrivialSourceLines: 2,
            unreviewedDiffLines: 80,
            unreviewedDiffFiles: 1,
          }),
        hasTestSetup: () => true,
      });

      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 0);

      await mutateWrite(host, {
        id: 'call_write',
        input: {
          path: 'src/a.ts',
          content: 'export const a = 1;\nexport const b = 2;\n',
        },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
      const call = host.syntheticCalls[0];
      assert.ok(call !== undefined);
      assert.equal(call.sessionID, 'ses_1');
      assert.equal(call.delivery, 'steer');
      assert.equal(call.resume, true);
      assert.ok(call.text.startsWith(REVIEW_STEER));
      assert.match(call.text, /Changed files this turn: `src\/a\.ts`\./);
      assert.match(
        call.text,
        /Unresolved mechanical notes this turn \(verify or fix\):\n- `src\/a\.ts`: debug-artifacts\n- `src\/z\.ts`: comments/,
      );
      assert.match(call.text, /Rules degraded by circuit breaker this turn \(re-check manually\): braced-conditionals\./);
      assert.match(call.text, /This run added a non-trivial amount of source code and changed no test file\./);
      assert.match(call.text, /This run changed several source files or many lines without a semantic review\./);

      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
    });
  });

  it('summarizes write, edit, patch, delete, rejects failures, and ignores identical writes', async () => {
    await withTempDir(async (root) => {
      writeFileSync(join(root, 'src', 'existing.ts'), 'line1\nline2\n');
      writeFileSync(join(root, 'src', 'same.ts'), 'export const same = 1;\n');
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            nonTrivialSourceLines: 4,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 0,
          }),
        hasTestSetup: () => true,
      });

      await mutateWrite(host, {
        id: 'write_existing',
        input: {
          path: 'src/existing.ts',
          content: 'line1\nline2\nline3\n',
        },
      });
      const patchText = [
        '*** Begin Patch',
        '*** Update File: src/patch.ts',
        '@@',
        '+one',
        '+',
        '+two',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, {
        tool: 'patch',
        id: 'patch_1',
        input: { patchText },
      });
      await afterTool(host, {
        tool: 'patch',
        id: 'patch_1',
        input: { patchText },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
      const firstText = host.syntheticCalls[0]?.text ?? '';
      assert.match(firstText, /`src\/existing\.ts`/);
      assert.match(firstText, /`src\/patch\.ts`/);
      assert.doesNotMatch(firstText, /non-trivial amount/);

      await prompt(host);
      await mutateWrite(host, {
        id: 'failed_write',
        input: { path: 'src/failed.ts', content: 'export const failed = 1;\n' },
        status: 'error',
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);

      await prompt(host);
      await beforeTool(host, { tool: 'read', id: 'read_1', input: { path: 'src/existing.ts' } });
      await afterTool(host, { tool: 'read', id: 'read_1', input: { path: 'src/existing.ts' } });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);

      await prompt(host);
      await mutateWrite(host, {
        id: 'identical_write',
        input: {
          path: 'src/same.ts',
          content: 'export const same = 1;\n',
        },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);

      await prompt(host);
      const deletePatch = [
        '*** Begin Patch',
        '*** Delete File: src/deleted.ts',
        '*** End Patch',
      ].join('\n');
      await beforeTool(host, { tool: 'patch', id: 'delete_1', input: { patchText: deletePatch } });
      await afterTool(host, { tool: 'patch', id: 'delete_1', input: { patchText: deletePatch } });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 2);
      assert.match(host.syntheticCalls[1]?.text ?? '', /`src\/deleted\.ts`/);
      assert.doesNotMatch(host.syntheticCalls[1]?.text ?? '', /non-trivial amount/);

      await prompt(host);
      await mutateWrite(host, {
        id: 'write_edit_budget',
        input: { path: 'src/one.ts', content: 'export const one = 1;\n' },
      });
      await beforeTool(host, {
        tool: 'edit',
        id: 'edit_1',
        input: {
          path: 'src/edit.ts',
          edits: [
            { oldString: 'a', newString: 'a\nb' },
            { oldString: 'c', newString: 'c\nd\ne' },
          ],
        },
      });
      await afterTool(host, {
        tool: 'edit',
        id: 'edit_1',
        input: { path: 'src/edit.ts' },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 3);
      const editText = host.syntheticCalls[2]?.text ?? '';
      assert.match(editText, /`src\/edit\.ts`/);
      assert.match(editText, /`src\/one\.ts`/);
      assert.match(editText, /non-trivial amount/);
    });
  });

  it('records test, source, and non-source mutations without treating tests as missing coverage', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            nonTrivialSourceLines: 1,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 0,
          }),
        hasTestSetup: () => true,
      });
      await mutateWrite(host, {
        id: 'write_test',
        input: { path: 'src/app.test.ts', content: 'export const testValue = 1;\n' },
      });
      await mutateWrite(host, {
        id: 'write_docs',
        input: { path: 'README.md', content: '# docs\n' },
      });
      await mutateWrite(host, {
        id: 'write_source',
        input: { path: 'src/app.ts', content: 'export const sourceValue = 1;\n' },
      });
      await host.runIdle('ses_1');
      const text = host.syntheticCalls[0]?.text ?? '';
      assert.match(text, /`README\.md`/);
      assert.match(text, /`src\/app\.test\.ts`/);
      assert.match(text, /`src\/app\.ts`/);
      assert.doesNotMatch(text, /non-trivial amount/);
    });
  });

  it('delivers review notes and Jev batches, confirming only non-empty batches', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            nonTrivialSourceLines: 0,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 1,
          }),
      });

      bus.emitReviewNote('ses_notes', 'Review note text');
      await host.runIdle('ses_notes');
      assert.equal(host.syntheticCalls.length, 1);
      const noteCall = host.syntheticCalls[0];
      assert.equal(noteCall?.text, `${WORKFLOW_REVIEW_STEER}\n\nReview note text`);
      assert.equal(noteCall?.delivery, 'steer');
      assert.equal(noteCall?.resume, true);
      assert.doesNotMatch(noteCall?.text ?? '', /Changed files/);
      assert.equal(bus.hasPendingReviewNotes('ses_notes'), false);

      let confirmed = 0;
      let pulled = false;
      let emptyPulled = false;
      const reviewedFiles: Array<readonly string[]> = [];
      bus.registerJevChannel({
        hasPendingNotes(sessionID) {
          return sessionID === 'ses_jev' && !pulled;
        },
        pullNotes(sessionID) {
          if (sessionID === 'ses_jev' && !pulled) {
            pulled = true;
            return {
              text: 'Jev finding text',
              confirmDelivered() {
                confirmed += 1;
              },
            };
          }
          if (sessionID === 'ses_empty' && !emptyPulled) {
            emptyPulled = true;
            return {
              text: '',
              confirmDelivered() {
                confirmed += 100;
              },
            };
          }
          return undefined;
        },
        hasReviewedFiles(sessionID, files) {
          reviewedFiles.push(files);
          return files.includes('src/x.ts');
        },
      });

      await host.runIdle('ses_jev');
      assert.equal(host.syntheticCalls.length, 2);
      assert.equal(
        host.syntheticCalls[1]?.text,
        `${WORKFLOW_REVIEW_STEER}\n\nJev finding text`,
      );
      assert.equal(confirmed, 1);

      await host.runIdle('ses_empty');
      assert.equal(host.syntheticCalls.length, 2);
      assert.equal(confirmed, 1);

      await prompt(host, 'ses_semantic');
      await mutateWrite(host, {
        id: 'semantic_write',
        sessionID: 'ses_semantic',
        input: { path: 'src/x.ts', content: 'export const x = 1;\n' },
      });
      await host.runIdle('ses_semantic');
      assert.equal(host.syntheticCalls.length, 3);
      assert.ok(reviewedFiles.some((files) => files.includes('src/x.ts')));
      const semanticText = host.syntheticCalls[2]?.text ?? '';
      assert.match(semanticText, /Changed files this turn: `src\/x\.ts`\./);
      assert.doesNotMatch(semanticText, /several source files or many lines/);
    });
  });

  it('respects subagent review modes and own background jobs', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      let subagent = true;
      let mode: ReviewSettings['subagents'] = 'off';
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            maxPasses: 2,
            subagents: mode,
            nonTrivialSourceLines: 0,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 0,
          }),
        hasTestSetup: () => false,
        isSubagent: async () => subagent,
      });

      await mutateWrite(host, {
        id: 'off_write',
        sessionID: 'ses_sub',
        input: { path: 'src/off.ts', content: 'export const off = 1;\n' },
      });
      await host.runIdle('ses_sub');
      assert.equal(host.syntheticCalls.length, 0);

      mode = 'inherit';
      await host.runIdle('ses_sub');
      assert.equal(host.syntheticCalls.length, 1);
      assert.ok(host.syntheticCalls[0]?.text.startsWith(REVIEW_STEER));

      await prompt(host, 'ses_sub');
      await mutateWrite(host, {
        id: 'once_write',
        sessionID: 'ses_sub',
        input: { path: 'src/once.ts', content: 'export const once = 1;\n' },
      });
      await host.runIdle('ses_sub');
      assert.equal(host.syntheticCalls.length, 2);
      mode = 'once';
      await mutateWrite(host, {
        id: 'once_write_2',
        sessionID: 'ses_sub',
        input: { path: 'src/once.ts', content: 'export const once = 2;\n' },
      });
      await host.runIdle('ses_sub');
      assert.equal(host.syntheticCalls.length, 2);
      mode = 'inherit';
      await host.runIdle('ses_sub');
      assert.equal(host.syntheticCalls.length, 3);

      subagent = false;
      await prompt(host, 'ses_bg');
      await mutateWrite(host, {
        id: 'bg_write',
        sessionID: 'ses_bg',
        input: { path: 'src/bg.ts', content: 'export const bg = 1;\n' },
      });
      await host.runIdle('ses_bg', [
        { kind: 'shell', sessionID: 'ses_bg' as never, shellID: 's1', command: 'x' },
      ]);
      assert.equal(host.syntheticCalls.length, 3);
      await host.runIdle('ses_bg', [
        { kind: 'shell', sessionID: 'ses_other' as never, shellID: 's2', command: 'x' },
      ]);
      assert.equal(host.syntheticCalls.length, 4);
    });
  });

  it('keeps state while a session runs and resets on prompt and revert events', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const sessionEvents = createSessionEvents(host.ctx);
      let running = false;
      try {
        await registerReviewGuard(host.ctx, bus, {
          loadSettings: () =>
            settingsWith({
              skipWhenVerified: false,
              nonTrivialSourceLines: 0,
              unreviewedDiffLines: 0,
              unreviewedDiffFiles: 0,
            }),
          hasTestSetup: () => false,
          sessionEvents,
          isSessionRunning: () => running,
        });

        await mutateWrite(host, {
          id: 'running_write',
          input: { path: 'src/running.ts', content: 'export const running = 1;\n' },
        });
        running = true;
        await prompt(host);
        running = false;
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 1);

        await prompt(host);
        await mutateWrite(host, {
          id: 'revert_write',
          input: { path: 'src/revert.ts', content: 'export const revert = 1;\n' },
        });
        host.emitHostEvent('session.revert.committed', { sessionID: 'ses_1' });
        await host.flushEvents();
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 1);

        await mutateWrite(host, {
          id: 'cleared_write',
          input: { path: 'src/cleared.ts', content: 'export const cleared = 1;\n' },
        });
        host.emitHostEvent('session.revert.cleared', { sessionID: 'ses_1' });
        await host.flushEvents();
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 1);

        await mutateWrite(host, {
          id: 'staged_write',
          input: { path: 'src/staged.ts', content: 'export const staged = 1;\n' },
        });
        host.emitHostEvent('session.revert.staged', { sessionID: 'ses_1' });
        await host.flushEvents();
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 1);

        await mutateWrite(host, {
          id: 'deleted_write',
          input: { path: 'src/deleted-ses.ts', content: 'export const d = 1;\n' },
        });
        host.emitHostEvent('session.deleted', {});
        host.emitHostEvent('session.deleted', { sessionID: 'ses_1' });
        await host.flushEvents();
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 1);

        await mutateWrite(host, {
          id: 'missing_session_write',
          input: { path: 'src/nosession.ts', content: 'export const none = 1;\n' },
        });
        host.emitHostEvent('session.revert.committed', {});
        await host.flushEvents();
        await host.runIdle('ses_1');
        assert.equal(host.syntheticCalls.length, 2);
        assert.match(host.syntheticCalls[1]?.text ?? '', /src\/nosession\.ts/);
      } finally {
        sessionEvents.dispose();
      }
    });
  });

  it('clears pending code diff when skipWhenVerified omits a clean turn without spending a pass', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: true,
            maxPasses: 1,
            nonTrivialSourceLines: 3,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 0,
          }),
        hasTestSetup: () => true,
      });

      await mutateWrite(host, {
        id: 'clean_1',
        input: {
          path: 'src/small1.ts',
          content: 'export const a = 1;\nexport const b = 2;\n',
        },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 0);

      await mutateWrite(host, {
        id: 'clean_2',
        input: {
          path: 'src/small2.ts',
          content: 'export const c = 3;\nexport const d = 4;\n',
        },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 0);

      await mutateWrite(host, {
        id: 'non_trivial',
        input: {
          path: 'src/big.ts',
          content:
            'export const l1 = 1;\nexport const l2 = 2;\nexport const l3 = 3;\n',
        },
      });
      await host.runIdle('ses_1');
      assert.equal(host.syntheticCalls.length, 1);
      assert.doesNotMatch(host.syntheticCalls[0]?.text ?? '', /small1|small2/);
      assert.match(host.syntheticCalls[0]?.text ?? '', /src\/big\.ts/);
    });
  });

  it('drops orphaned pending mutations for a session on turn reset without affecting other sessions', async () => {
    await withTempDir(async (root) => {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      await registerReviewGuard(host.ctx, bus, {
        loadSettings: () =>
          settingsWith({
            skipWhenVerified: false,
            nonTrivialSourceLines: 0,
            unreviewedDiffLines: 0,
            unreviewedDiffFiles: 0,
          }),
        hasTestSetup: () => false,
      });

      await beforeTool(host, {
        id: 'orphan_s1',
        sessionID: 'ses_1',
        input: { path: 'src/s1.ts', content: 'export const s1 = 1;\n' },
      });
      await beforeTool(host, {
        id: 'keep_s2',
        sessionID: 'ses_2',
        input: { path: 'src/s2.ts', content: 'export const s2 = 1;\n' },
      });

      await prompt(host, 'ses_1');
      await afterTool(host, {
        id: 'orphan_s1',
        sessionID: 'ses_1',
        input: { path: 'src/s1.ts' },
      });
      await afterTool(host, {
        id: 'keep_s2',
        sessionID: 'ses_2',
        input: { path: 'src/s2.ts' },
      });

      await host.runIdle('ses_1');
      await host.runIdle('ses_2');
      assert.equal(host.syntheticCalls.length, 1);
      assert.equal(host.syntheticCalls[0]?.sessionID, 'ses_2');
    });
  });
});
