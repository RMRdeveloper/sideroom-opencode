import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFileState, GATE_RULE_ID, requestFitsBudget } from './model.ts';
import {
  buildAskReview,
  buildBoardReview,
  completedItems,
  completionIds,
  createWorkflowEvidence,
  recordFileEvidence,
  resetWorkflowEvidence,
} from './workflow.ts';

const questionnaire = {
  questions: [
    {
      id: 'storage',
      prompt: 'Choose storage',
      options: [
        { value: 'local', label: 'Local' },
        { value: 'remote', label: 'Remote' },
      ],
      recommendationIndex: 0,
    },
  ],
};
const completed = [
  { id: 'build', content: 'Implement storage', status: 'completed' as const },
];

test('reviews only parsed question wording, with no answers or conversation', () => {
  const request = buildAskReview({
    ...questionnaire,
    conversation: 'private chat',
    answers: ['private answer'],
  });
  assert.ok(request && requestFitsBudget(request));
  assert.deepEqual(Object.keys(request.state as object), ['kind', 'questions']);
  assert.ok(request.questions[GATE_RULE_ID]);
  assert.ok(request.questions['question-options']);
  assert.ok(request.questions['question-recommendation']);
  assert.equal(buildAskReview(questionnaire, 'jev-custom')?.model, 'jev-custom');
  assert.doesNotMatch(JSON.stringify(request), /private chat|private answer/);
  assert.equal(buildAskReview({ questions: [] }), undefined);
  assert.equal(
    buildAskReview({
      questions: [
        { ...questionnaire.questions[0], prompt: 'x'.repeat(33_000) },
      ],
    }),
    undefined,
  );
});

test('validates board results and excludes pending work', () => {
  assert.equal(
    completedItems({ error: 'invalid', items: completed }),
    undefined,
  );
  assert.equal(completedItems({ items: [{ id: 'broken' }] }), undefined);
  assert.deepEqual(
    completedItems({
      items: [
        ...completed,
        { id: 'next', content: 'Continue', status: 'in_progress' },
      ],
    }),
    completed,
  );
});

test('asks about new completions only with evidence, once per unchanged completion', () => {
  const evidence = createWorkflowEvidence();
  assert.equal(buildBoardReview({ items: completed, evidence }), undefined);
  resetWorkflowEvidence(evidence);
  recordFileEvidence(
    evidence,
    buildFileState(
      'src/storage.ts',
      'export const save = () => true;',
      'edit',
      [],
    ),
  );
  const request = buildBoardReview({ items: completed, evidence });
  assert.ok(request && requestFitsBudget(request));
  assert.equal(buildBoardReview({ items: completed, evidence }), undefined);
  buildBoardReview({ items: [], evidence });
  assert.ok(buildBoardReview({ items: completed, evidence }));
});

test('bounds evidence and omits whole oversized snapshots', () => {
  const evidence = createWorkflowEvidence();
  for (let index = 0; index < 6; index += 1) {
    recordFileEvidence(
      evidence,
      buildFileState(`src/file${index}.ts`, 'x'.repeat(14_000), 'edit', []),
    );
  }
  assert.equal(evidence.files.size, 4);
  assert.equal(evidence.partial, true);
  const request = buildBoardReview({ items: completed, evidence });
  assert.ok(request && requestFitsBudget(request));
  const state = request.state as {
    evidence: { files: unknown[]; partial: boolean };
  };
  assert.equal(state.evidence.files.length, 2);
  assert.equal(state.evidence.partial, true);
  resetWorkflowEvidence(evidence);
  assert.equal(evidence.files.size, 0);
  assert.equal(evidence.completed.size, 0);
});

test('does not reconsider untouched completed tasks and passes custom model through', () => {
  const evidence = createWorkflowEvidence();
  recordFileEvidence(
    evidence,
    buildFileState('src/storage.ts', 'export const save = () => true;', 'edit', []),
  );
  const first = buildBoardReview({ items: completed, evidence });
  assert.ok(first);
  const changed = [{ ...completed[0]!, content: 'Implement storage v2' }];
  assert.ok(buildBoardReview({ items: changed, evidence }));
  assert.equal(buildBoardReview({ items: changed, evidence }), undefined);

  resetWorkflowEvidence(evidence);
  recordFileEvidence(
    evidence,
    buildFileState('src/huge.ts', 'x'.repeat(70_000), 'edit', []),
  );
  assert.equal(buildBoardReview({ items: changed, evidence }), undefined);

  resetWorkflowEvidence(evidence);
  const samePath = buildFileState(
    'src/same.ts',
    'export const first = 1;',
    'edit',
    [],
  );
  recordFileEvidence(evidence, samePath);
  recordFileEvidence(
    evidence,
    buildFileState('src/same.ts', 'export const second = 2;', 'write', []),
  );
  assert.equal(evidence.files.size, 1);
  assert.equal(evidence.partial, false);
  assert.equal(
    evidence.files.get('src/same.ts')?.file.body,
    'export const second = 2;',
  );

  resetWorkflowEvidence(evidence);
  recordFileEvidence(
    evidence,
    buildFileState('src/storage.ts', 'export const save = () => true;', 'edit', []),
  );
  const request = buildBoardReview({
    items: completed,
    evidence,
    changedIds: new Set(['build']),
    model: 'jev-custom',
  });
  assert.ok(request);
  assert.equal(request.model, 'jev-custom');
  assert.ok(request.questions[GATE_RULE_ID]);
  resetWorkflowEvidence(evidence);
  recordFileEvidence(
    evidence,
    buildFileState('src/storage.ts', 'export const save = () => true;', 'edit', []),
  );
  assert.equal(
    buildBoardReview({
      items: completed,
      evidence,
      changedIds: new Set(['other']),
    }),
    undefined,
  );
});

test('extracts newly completed board ids from valid propose and update calls', () => {
  assert.equal(completionIds(null).size, 0);
  assert.equal(completionIds({}).size, 0);
  assert.equal(completionIds({ action: 'update', patches: [] }).size, 0);
  assert.deepEqual(
    [
      ...completionIds({
        action: 'propose',
        items: [
          { id: 'done', content: 'Done', status: 'completed' },
          { id: 'next', content: 'Next', status: 'in_progress' },
          { id: 'later', content: 'Later', status: 'pending' },
          { id: 'drop', content: 'Dropped', status: 'cancelled' },
        ],
      }),
    ],
    ['done'],
  );
  assert.deepEqual(
    [
      ...completionIds({
        action: 'update',
        patches: [
          { id: 'a', status: 'completed' },
          { id: 'b', content: 'Changed wording' },
          { id: 'c', status: 'pending' },
          { id: 'd', status: 'cancelled' },
        ],
      }),
    ],
    ['a', 'b'],
  );
  assert.deepEqual(
    [
      ...completionIds({
        action: 'propose',
        items: JSON.stringify(completed),
      }),
    ],
    ['build'],
  );
});
