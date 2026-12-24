import assert from 'node:assert/strict';
import test from 'node:test';
import type { AskQuestion } from './model.ts';
import { normalizeQuestions } from './model.ts';
import {
  type AskIntent,
  type AskState,
  askAllAnswered,
  askEditorText,
  askOptionsAt,
  askQuestionAt,
  askSelectedIndices,
  initialAskState,
  isReservedOption,
  reduceAsk,
  SUBMIT_ROW,
} from './state.ts';

const BATCH: readonly AskQuestion[] = normalizeQuestions([
  {
    id: 'scope',
    label: 'Scope',
    prompt: 'Who should receive the first rollout?',
    options: [
      { value: 'pilot', label: 'Pilot with one team' },
      { value: 'all', label: 'Roll out to every team now' },
    ],
    recommendationIndex: 1,
  },
  {
    id: 'concerns',
    label: 'Concerns',
    prompt: 'Which concerns should the plan cover?',
    selectionMode: 'multiple',
    options: [
      { value: 'perf', label: 'Performance' },
      { value: 'a11y', label: 'Accessibility' },
    ],
    recommendedIndices: [0],
  },
]);

function apply(state: AskState, intent: AskIntent): AskState {
  return reduceAsk({ state, intent, questions: BATCH }).state;
}

function answeredScope(state: AskState): AskState {
  return apply(state, { kind: 'choose', index: 0 });
}

function onSubmit(): AskState {
  return apply(initialAskState(BATCH), { kind: 'cycleTab', delta: -1 });
}

test('starts on the first tab with the recommended option focused', () => {
  const state = initialAskState(BATCH);

  assert.equal(state.tab, 0);
  assert.equal(state.optionIndex, 1);
  assert.equal(state.submitRow, SUBMIT_ROW.send);
  assert.equal(state.answers.size, 0);
  assert.equal(state.note, '');
  assert.equal(state.editor, null);
});

test('selecting an option saves the answer and moves to the next tab', () => {
  const state = answeredScope(initialAskState(BATCH));

  assert.equal(state.tab, 1);
  assert.equal(state.answers.get('scope')?.label, 'Pilot with one team');
  assert.equal(state.answers.get('scope')?.index, 1);
});

test('selecting the last question goes to the submit tab', () => {
  const onConcerns = answeredScope(initialAskState(BATCH));
  const answered = apply(onConcerns, { kind: 'toggle', index: 0 });
  const submitted = apply(answered, { kind: 'confirm' });

  assert.equal(submitted.tab, BATCH.length);
  assert.equal(askAllAnswered(submitted, BATCH), true);
});

test('Out of scope answers the question and moves on', () => {
  const state = apply(initialAskState(BATCH), { kind: 'choose', index: 2 });

  assert.equal(state.tab, 1);
  assert.equal(state.answers.get('scope')?.outOfScope, true);
});

test('the custom row opens the answer editor without saving a choice', () => {
  const state = apply(initialAskState(BATCH), { kind: 'choose', index: 3 });

  assert.deepEqual(state.editor, { kind: 'answer', questionId: 'scope' });
  assert.equal(state.answers.size, 0);
  assert.equal(askEditorText(state, BATCH), '');
});

test('a written custom answer is saved and advances, an empty one is dropped', () => {
  const editing = apply(initialAskState(BATCH), { kind: 'choose', index: 3 });
  const saved = apply(editing, { kind: 'saveEditor', text: '  Both, staged  ' });
  const dropped = apply(editing, { kind: 'saveEditor', text: '   ' });

  assert.equal(saved.answers.get('scope')?.wasCustom, true);
  assert.equal(saved.answers.get('scope')?.label, 'Both, staged');
  assert.equal(saved.editor, null);
  assert.equal(saved.tab, 1);
  assert.equal(dropped.answers.size, 0);
  assert.equal(dropped.editor, null);
  assert.equal(dropped.tab, 0);
});

test('toggling keeps the selected indexes ascending and clears the answer last', () => {
  const onConcerns = answeredScope(initialAskState(BATCH));
  const first = apply(onConcerns, { kind: 'toggle', index: 1 });
  const both = apply(first, { kind: 'toggle', index: 0 });
  const cleared = apply(both, { kind: 'toggle', index: 0 });

  assert.deepEqual(askSelectedIndices(first, BATCH), [1]);
  assert.deepEqual(askSelectedIndices(both, BATCH), [0, 1]);
  assert.equal(both.answers.get('concerns')?.value, 'perf');
  assert.deepEqual(askSelectedIndices(cleared, BATCH), [1]);
  assert.equal(cleared.answers.has('concerns'), true);
});

test('confirming a multiple-selection question needs one selection', () => {
  const onConcerns = answeredScope(initialAskState(BATCH));
  const blocked = apply(onConcerns, { kind: 'confirm' });
  const advanced = apply(
    apply(blocked, { kind: 'toggle', index: 1 }),
    { kind: 'confirm' },
  );

  assert.equal(blocked.tab, 1);
  assert.equal(advanced.tab, BATCH.length);
});

test('focus movement stays inside the option list and the submit rows', () => {
  const top = apply(apply(initialAskState(BATCH), { kind: 'move', delta: -1 }), {
    kind: 'move',
    delta: -1,
  });
  const bottom = apply(apply(top, { kind: 'move', delta: 9 }), {
    kind: 'move',
    delta: 1,
  });
  const submitted = apply(apply(onSubmit(), { kind: 'move', delta: 9 }), {
    kind: 'move',
    delta: 9,
  });

  assert.equal(top.optionIndex, 0);
  assert.equal(bottom.optionIndex, askOptionsAt(bottom, BATCH).length - 1);
  assert.equal(submitted.submitRow, SUBMIT_ROW.note);
});

test('tabs wrap in both directions across the submit step', () => {
  const state = initialAskState(BATCH);
  const back = apply(state, { kind: 'cycleTab', delta: -1 });
  const forward = apply(back, { kind: 'cycleTab', delta: 1 });
  const next = apply(forward, { kind: 'cycleTab', delta: 1 });

  assert.equal(back.tab, BATCH.length);
  assert.equal(forward.tab, 0);
  assert.equal(next.tab, 1);
});

test('returning to a question restores the option that was saved', () => {
  const answered = apply(
    apply(initialAskState(BATCH), { kind: 'choose', index: 0 }),
    { kind: 'cycleTab', delta: -1 },
  );

  assert.equal(answered.tab, 0);
  assert.equal(answered.optionIndex, 0);
});

test('the note is trimmed, kept with pending questions and cleared when empty', () => {
  const noteEditing = apply(
    apply(onSubmit(), { kind: 'move', delta: 1 }),
    { kind: 'confirm' },
  );
  const saved = apply(noteEditing, {
    kind: 'saveEditor',
    text: '  Only one team is ready.\nStart there.  ',
  });
  const reopened = apply(saved, { kind: 'confirm' });
  const emptied = apply(reopened, { kind: 'saveEditor', text: '  ' });

  assert.equal(saved.note, 'Only one team is ready.\nStart there.');
  assert.equal(saved.submitRow, SUBMIT_ROW.note);
  assert.equal(askEditorText(reopened, BATCH), 'Only one team is ready.\nStart there.');
  assert.equal(emptied.note, '');
  assert.equal(askAllAnswered(emptied, BATCH), false);
});

test('sending needs every question answered', () => {
  const blocked = reduceAsk({
    state: onSubmit(),
    intent: { kind: 'confirm' },
    questions: BATCH,
  });
  const readyState = apply(
    apply(answeredScope(initialAskState(BATCH)), { kind: 'toggle', index: 0 }),
    { kind: 'confirm' },
  );
  const ready = reduceAsk({
    state: readyState,
    intent: { kind: 'confirm' },
    questions: BATCH,
  });

  assert.equal(blocked.effect.kind, 'none');
  assert.deepEqual(ready.effect, { kind: 'finish', cancelled: false });
});

test('cancelling reports a finish effect with the answers already given', () => {
  const step = reduceAsk({
    state: answeredScope(initialAskState(BATCH)),
    intent: { kind: 'finish', cancelled: true },
    questions: BATCH,
  });

  assert.deepEqual(step.effect, { kind: 'finish', cancelled: true });
  assert.equal(step.state.answers.size, 1);
});

test('reducing never mutates the state it receives', () => {
  const state = initialAskState(BATCH);
  apply(state, { kind: 'choose', index: 0 });

  assert.equal(state.answers.size, 0);
  assert.equal(state.tab, 0);
});

test('handles empty batches, missing questions, and out-of-range state safely', () => {
  const empty = initialAskState([]);
  assert.equal(empty.optionIndex, 0);
  assert.equal(askQuestionAt(empty, []), undefined);
  assert.deepEqual(askOptionsAt(empty, []), []);
  assert.deepEqual(askSelectedIndices(empty, []), []);
  assert.equal(askAllAnswered(empty, []), true);
  assert.equal(askAllAnswered(initialAskState(BATCH), BATCH), false);
  assert.equal(askEditorText(empty, []), '');

  const outside = { ...initialAskState(BATCH), tab: 99 };
  assert.equal(askQuestionAt(outside, BATCH), undefined);
  assert.deepEqual(askOptionsAt(outside, BATCH), []);
  assert.deepEqual(askSelectedIndices(outside, BATCH), []);
  assert.equal(reduceAsk({ state: outside, intent: { kind: 'confirm' }, questions: BATCH }).effect.kind, 'none');
  assert.equal(reduceAsk({ state: outside, intent: { kind: 'choose', index: 0 }, questions: BATCH }).effect.kind, 'none');
  assert.equal(reduceAsk({ state: outside, intent: { kind: 'toggle', index: 0 }, questions: BATCH }).effect.kind, 'none');
  assert.equal(reduceAsk({ state: outside, intent: { kind: 'move', delta: 1 }, questions: BATCH }).state.optionIndex, 0);
  assert.equal(reduceAsk({ state: outside, intent: { kind: 'cycleTab', delta: 1 }, questions: BATCH }).state.tab, 1);
});

test('handles editor clearing, reserved toggles, custom answers, and submit rows', () => {
  const initial = initialAskState(BATCH);
  assert.equal(
    reduceAsk({ state: initial, intent: { kind: 'closeEditor' }, questions: BATCH }).state.editor,
    null,
  );
  assert.equal(
    reduceAsk({ state: initial, intent: { kind: 'saveEditor', text: 'x' }, questions: BATCH }).state,
    initial,
  );

  const customEditor = apply(initial, { kind: 'choose', index: 3 });
  const cancelledEditor = apply(customEditor, { kind: 'closeEditor' });
  assert.equal(cancelledEditor.editor, null);
  assert.equal(cancelledEditor.answers.size, 0);
  const customSaved = apply(customEditor, { kind: 'saveEditor', text: 'Both' });
  assert.equal(askEditorText({ ...customSaved, editor: { kind: 'answer', questionId: 'scope' } }, BATCH), 'Both');
  assert.equal(askEditorText({ ...customSaved, editor: { kind: 'answer', questionId: 'missing' } }, BATCH), '');
  const withNormal = apply(initial, { kind: 'choose', index: 0 });
  assert.equal(askEditorText({ ...withNormal, editor: { kind: 'answer', questionId: 'scope' } }, BATCH), '');
  assert.equal(askEditorText({ ...initial, editor: { kind: 'note' }, note: 'keep note' }, BATCH), 'keep note');
  assert.equal(
    apply(apply(initial, { kind: 'choose', index: 3 }), { kind: 'saveEditor', text: '   ' }).editor,
    null,
  );
  assert.equal(
    reduceAsk({
      state: { ...initial, editor: { kind: 'answer', questionId: 'missing' } },
      intent: { kind: 'saveEditor', text: 'value' },
      questions: BATCH,
    }).state.editor,
    null,
  );

  const toggledOther = apply(initial, { kind: 'toggle', index: 3 });
  assert.deepEqual(toggledOther.editor, { kind: 'answer', questionId: 'scope' });
  const toggledOut = apply(initial, { kind: 'toggle', index: 2 });
  assert.equal(toggledOut.answers.get('scope')?.outOfScope, true);
  assert.equal(apply(initial, { kind: 'toggle', index: 99 }).answers.size, 0);
  assert.deepEqual(apply(initial, { kind: 'choose', index: 99 }), initial);

  assert.equal(isReservedOption({ value: 'a', label: 'a' }), false);
  assert.equal(isReservedOption({ value: 'a', label: 'a', isOther: true }), true);
  assert.equal(isReservedOption({ value: 'a', label: 'a', isOutOfScope: true }), true);

  const submit = onSubmit();
  const noteEditor = apply(submit, { kind: 'choose', index: SUBMIT_ROW.note });
  assert.deepEqual(noteEditor.editor, { kind: 'note' });
  assert.equal(noteEditor.submitRow, SUBMIT_ROW.note);
  assert.deepEqual(apply(submit, { kind: 'choose', index: SUBMIT_ROW.send }), submit);
  const fromCustom = apply(
    apply(
      apply(initial, { kind: 'cycleTab', delta: -1 }),
      { kind: 'cycleTab', delta: -1 },
    ),
    { kind: 'cycleTab', delta: -1 },
  );
  assert.equal(fromCustom.tab, 0);
});
