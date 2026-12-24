import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GATE_RULE_ID, type JevNote } from './model.ts';
import {
  buildPlanRequestBody,
  filePathsIn,
  formatPlanNotes,
  JEV_PLAN_GATE_QUESTION,
  JEV_PLAN_RULES,
  latestAssistantReply,
} from './plan.ts';

describe('jev plan review helpers', () => {
  it('extracts mentioned source paths safely up to the limit', () => {
    const plan =
      'Update src/a.ts and packages/web/src/b.tsx and src/c.py and src/d.go and src/e.rs; skip ../outside/x.ts, src/.hidden.ts, src/secrets/y.ts, src/a.ts';
    assert.deepEqual(filePathsIn(plan), [
      'src/a.ts',
      'packages/web/src/b.tsx',
      'src/c.py',
      'src/d.go',
    ]);
    assert.deepEqual(filePathsIn(plan, 2), [
      'src/a.ts',
      'packages/web/src/b.tsx',
    ]);
    assert.deepEqual(filePathsIn(plan, 0), []);
    assert.deepEqual(filePathsIn('no paths here'), []);
  });

  it('builds plan request bodies and omits evidence-only rules without files', () => {
    assert.deepEqual(
      JEV_PLAN_RULES.map((rule) => rule.id),
      [
        'plan-duplicates-existing',
        'plan-abstraction-justified',
        'plan-bundled-decisions',
        'plan-verification',
        'plan-contradicts-evidence',
      ],
    );
    for (const rule of [JEV_PLAN_GATE_QUESTION, ...JEV_PLAN_RULES]) {
      assert.equal(rule.question.type, 'noul');
      assert.ok(rule.question.instructions.length > 20, rule.id);
      assert.ok(rule.question.criteria.true.length > 20, rule.id);
      assert.ok(rule.question.criteria.false.length > 20, rule.id);
    }
    const withFiles = buildPlanRequestBody({
      plan: 'Change src/a.ts with tests',
      files: [{ path: 'src/a.ts', body: 'export const a = 1;' }],
      model: 'jev-x',
    });
    assert.equal(withFiles.model, 'jev-x');
    assert.deepEqual(withFiles.state, {
      plan: {
        text: 'Change src/a.ts with tests',
        mentionedFiles: ['src/a.ts'],
      },
      files: [{ path: 'src/a.ts', body: 'export const a = 1;' }],
    });
    assert.ok(GATE_RULE_ID in withFiles.questions);
    for (const rule of JEV_PLAN_RULES) {
      assert.ok(rule.id in withFiles.questions);
    }

    const withoutFiles = buildPlanRequestBody({
      plan: 'Change src/a.ts',
      files: [],
      model: 'jev-x',
    });
    assert.equal('plan-duplicates-existing' in withoutFiles.questions, false);
    assert.equal('plan-abstraction-justified' in withoutFiles.questions, false);
    assert.equal('plan-contradicts-evidence' in withoutFiles.questions, false);
    assert.equal('plan-bundled-decisions' in withoutFiles.questions, true);
    assert.equal('plan-verification' in withoutFiles.questions, true);
  });

  it('formats plan notes with and without a model', () => {
    const base: JevNote = {
      path: 'sideroom_plan',
      ruleId: 'plan-verification',
      probability: 0.925,
      model: 'jev-2026',
      dependencies: [],
    };
    const text = formatPlanNotes([base]);
    assert.match(
      text,
      /Sideroom Jev plan review \(model jev-2026, advisory, never a gate\):/,
    );
    assert.match(text, /- \[plan-verification\] p=0\.93/);
    assert.match(text, /Jev is a classifier over the plan/);

    const noModel = formatPlanNotes([{ ...base, model: undefined }]);
    assert.match(
      noModel,
      /Sideroom Jev plan review \(advisory, never a gate\):/,
    );
    const laterModel = formatPlanNotes([
      { ...base, model: undefined, probability: 0.91 },
      { ...base, model: 'jev-later', ruleId: 'plan-verification', probability: 0.81 },
    ]);
    assert.match(laterModel, /model jev-later, advisory, never a gate/);
    assert.match(laterModel, /p=0\.91/);
    assert.match(laterModel, /p=0\.81/);
  });

  it('finds the latest non-empty assistant text and agent', () => {
    assert.equal(latestAssistantReply([]), undefined);
    assert.equal(latestAssistantReply([{ type: 'user', text: 'hi' }]), undefined);
    const messages = [
      {
        type: 'assistant',
        agent: 'build',
        content: [{ type: 'text', text: 'old' }],
      },
      {
        type: 'assistant',
        agent: 'plan',
        content: [
          { type: 'reasoning', text: 'think' },
          { type: 'text', text: 'plan line 1' },
          { type: 'text', text: 'plan line 2' },
        ],
      },
      {
        type: 'assistant',
        agent: 'plan',
        content: [{ type: 'text', text: '   ' }],
      },
    ];
    assert.deepEqual(latestAssistantReply(messages), {
      agent: 'plan',
      text: 'plan line 1\nplan line 2',
    });
    assert.deepEqual(
      latestAssistantReply([
        { type: 'assistant', content: [{ type: 'text', text: 'no agent' }] },
      ]),
      { agent: undefined, text: 'no agent' },
    );
    assert.equal(
      latestAssistantReply([
        { type: 'assistant', content: [{ type: 'reasoning', text: 'only think' }] },
      ]),
      undefined,
    );
    assert.equal(
      latestAssistantReply([
        null,
        'text',
        { type: 'assistant', content: 'not-array' },
        { type: 'assistant', content: [null, { type: 'text', text: 3 }] },
      ]),
      undefined,
    );
  });
});
