import {
  type AskAnswer,
  type AskQuestion,
  MULTIPLE_SELECTION_MODE,
  normalizeNote,
  OUT_OF_SCOPE_LABEL,
  OUT_OF_SCOPE_VALUE,
  renderOptions,
  type RenderOption,
} from './model.ts';
import { answerFromSelections, toggleSelection } from './selection.ts';

export type AskEditorTarget =
  | { readonly kind: 'answer'; readonly questionId: string }
  | { readonly kind: 'note' };

export interface AskState {
  readonly tab: number;
  readonly optionIndex: number;
  readonly submitRow: number;
  readonly answers: ReadonlyMap<string, AskAnswer>;
  readonly note: string;
  readonly editor: AskEditorTarget | null;
}

export type AskIntent =
  | { readonly kind: 'move'; readonly delta: number }
  | { readonly kind: 'choose'; readonly index: number }
  | { readonly kind: 'confirm' }
  | { readonly kind: 'toggle'; readonly index: number }
  | { readonly kind: 'cycleTab'; readonly delta: number }
  | { readonly kind: 'closeEditor' }
  | { readonly kind: 'saveEditor'; readonly text: string }
  | { readonly kind: 'finish'; readonly cancelled: boolean };

export type AskEffect =
  | { readonly kind: 'none' }
  | { readonly kind: 'finish'; readonly cancelled: boolean };

export interface AskStep {
  readonly state: AskState;
  readonly effect: AskEffect;
}

export interface AskReducerInput {
  readonly state: AskState;
  readonly intent: AskIntent;
  readonly questions: readonly AskQuestion[];
}

export const SUBMIT_ROW = {
  send: 0,
  note: 1,
} as const;

interface AskForm {
  readonly state: AskState;
  readonly questions: readonly AskQuestion[];
}

export function initialAskState(questions: readonly AskQuestion[]): AskState {
  const first = questions[0];
  return {
    tab: 0,
    optionIndex: first?.recommendedIndices[0] ?? 0,
    submitRow: SUBMIT_ROW.send,
    answers: new Map<string, AskAnswer>(),
    note: '',
    editor: null,
  };
}

export function askQuestionAt(
  state: AskState,
  questions: readonly AskQuestion[],
): AskQuestion | undefined {
  return questions[state.tab];
}

export function askOptionsAt(
  state: AskState,
  questions: readonly AskQuestion[],
): readonly RenderOption[] {
  const question = askQuestionAt(state, questions);
  return question === undefined ? [] : renderOptions(question);
}

export function askAllAnswered(
  state: AskState,
  questions: readonly AskQuestion[],
): boolean {
  return questions.every((question) => state.answers.has(question.id));
}

export function askSelectedIndices(
  state: AskState,
  questions: readonly AskQuestion[],
): readonly number[] {
  const question = askQuestionAt(state, questions);
  if (question === undefined) {
    return [];
  }
  const saved = state.answers.get(question.id);
  if (saved?.selections === undefined) {
    return [];
  }
  return saved.selections.map((selection) => selection.index - 1);
}

export function askEditorText(
  state: AskState,
  questions: readonly AskQuestion[],
): string {
  const target = state.editor;
  if (target === null) {
    return '';
  }
  if (target.kind === 'note') {
    return state.note;
  }
  const question = questions.find((entry) => entry.id === target.questionId);
  if (question === undefined) {
    return '';
  }
  const saved = state.answers.get(question.id);
  return saved?.wasCustom === true ? saved.label : '';
}

export function isReservedOption(option: RenderOption): boolean {
  return option.isOther === true || option.isOutOfScope === true;
}

export function reduceAsk({
  state,
  intent,
  questions,
}: AskReducerInput): AskStep {
  const form: AskForm = { state, questions };
  switch (intent.kind) {
    case 'move':
      return step(moveFocus(form, intent.delta));
    case 'cycleTab':
      return step(cycleTab(form, intent.delta));
    case 'choose':
      return chooseAt(form, intent.index);
    case 'confirm':
      return confirmFocused(form);
    case 'toggle':
      return toggleAt(form, intent.index);
    case 'closeEditor':
      return step({ ...state, editor: null });
    case 'saveEditor':
      return saveEditorText(form, intent.text);
    case 'finish':
      return { state, effect: { kind: 'finish', cancelled: intent.cancelled } };
  }
}

function step(state: AskState): AskStep {
  return { state, effect: { kind: 'none' } };
}

function withAnswer(form: AskForm, answer: AskAnswer): AskForm {
  const answers = new Map(form.state.answers);
  answers.set(answer.id, answer);
  return { ...form, state: { ...form.state, answers } };
}

function cycleTab(form: AskForm, delta: number): AskState {
  return focusTab(form, wrapTab(form.state.tab + delta, form.questions.length + 1));
}

function wrapTab(tab: number, total: number): number {
  return ((tab % total) + total) % total;
}

function focusTab(form: AskForm, tab: number): AskState {
  const nextTab = Math.min(Math.max(tab, 0), form.questions.length);
  const question = form.questions[nextTab];
  if (question === undefined) {
    return { ...form.state, tab: nextTab, submitRow: SUBMIT_ROW.send };
  }
  const saved = form.state.answers.get(question.id);
  const optionIndex =
    saved?.index !== undefined
      ? saved.index - 1
      : (question.recommendedIndices[0] ?? 0);
  return {
    ...form.state,
    tab: nextTab,
    optionIndex,
    submitRow: SUBMIT_ROW.send,
  };
}

function advanceAfterAnswer(form: AskForm): AskState {
  if (form.state.tab < form.questions.length - 1) {
    return focusTab(form, form.state.tab + 1);
  }
  return focusTab(form, form.questions.length);
}

function focusableCount(form: AskForm): number {
  if (form.state.tab === form.questions.length) {
    return SUBMIT_ROW.note + 1;
  }
  return askOptionsAt(form.state, form.questions).length;
}

function moveFocus(form: AskForm, delta: number): AskState {
  const last = Math.max(focusableCount(form) - 1, 0);
  if (form.state.tab === form.questions.length) {
    return {
      ...form.state,
      submitRow: clampFocus(form.state.submitRow + delta, last),
    };
  }
  return {
    ...form.state,
    optionIndex: clampFocus(form.state.optionIndex + delta, last),
  };
}

function clampFocus(value: number, last: number): number {
  return Math.min(Math.max(value, 0), last);
}

function confirmFocused(form: AskForm): AskStep {
  const { state, questions } = form;
  if (state.tab === questions.length) {
    return chooseSubmitRow(form, state.submitRow);
  }
  const question = askQuestionAt(state, questions);
  if (question === undefined) {
    return step(state);
  }
  if (question.selectionMode === MULTIPLE_SELECTION_MODE) {
    if (askSelectedIndices(state, questions).length === 0) {
      return step(state);
    }
    return step(advanceAfterAnswer(form));
  }
  return chooseAt(form, state.optionIndex);
}

function chooseAt(form: AskForm, index: number): AskStep {
  const { state, questions } = form;
  if (state.tab === questions.length) {
    return chooseSubmitRow(form, index);
  }
  const question = askQuestionAt(state, questions);
  const option = askOptionsAt(state, questions)[index];
  if (question === undefined || option === undefined) {
    return step(state);
  }
  if (option.isOther === true) {
    return step({
      ...state,
      editor: { kind: 'answer', questionId: question.id },
    });
  }
  if (option.isOutOfScope === true) {
    return step(
      advanceAfterAnswer(withAnswer(form, outOfScopeAnswer(question, index))),
    );
  }
  return step(
    advanceAfterAnswer(withAnswer(form, selectedAnswer(question, index))),
  );
}

function chooseSubmitRow(form: AskForm, index: number): AskStep {
  const { state, questions } = form;
  if (index === SUBMIT_ROW.note) {
    return step({
      ...state,
      editor: { kind: 'note' },
      submitRow: SUBMIT_ROW.note,
    });
  }
  if (!askAllAnswered(state, questions)) {
    return step(state);
  }
  return { state, effect: { kind: 'finish', cancelled: false } };
}

function toggleAt(form: AskForm, index: number): AskStep {
  const { state, questions } = form;
  const question = askQuestionAt(state, questions);
  const option = askOptionsAt(state, questions)[index];
  if (question === undefined || option === undefined) {
    return step(state);
  }
  if (isReservedOption(option)) {
    return chooseAt(form, index);
  }
  const next = toggleSelection(askSelectedIndices(state, questions), index);
  const answers = new Map(state.answers);
  if (next.length === 0) {
    answers.delete(question.id);
  } else {
    answers.set(question.id, answerFromSelections(question, next));
  }
  return step({ ...state, answers });
}

function saveEditorText(form: AskForm, text: string): AskStep {
  const { state, questions } = form;
  const target = state.editor;
  if (target === null) {
    return step(state);
  }
  if (target.kind === 'note') {
    return step({
      ...state,
      note: normalizeNote(text) ?? '',
      editor: null,
      submitRow: SUBMIT_ROW.note,
    });
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return step({ ...state, editor: null });
  }
  const question = questions.find((entry) => entry.id === target.questionId);
  if (question === undefined) {
    return step({ ...state, editor: null });
  }
  const cleared: AskForm = { ...form, state: { ...state, editor: null } };
  const answered = withAnswer(cleared, {
    id: question.id,
    value: trimmed,
    label: trimmed,
    wasCustom: true,
    outOfScope: false,
    index: renderOptions(question).length,
  });
  return step(advanceAfterAnswer(answered));
}

function selectedAnswer(question: AskQuestion, index: number): AskAnswer {
  const option = question.options[index];
  if (option === undefined) {
    throw new Error(
      `Question '${question.id}' has no option at index ${String(index)}`,
    );
  }
  return {
    id: question.id,
    value: option.value,
    label: option.label,
    wasCustom: false,
    outOfScope: false,
    index: index + 1,
  };
}

function outOfScopeAnswer(question: AskQuestion, index: number): AskAnswer {
  return {
    id: question.id,
    value: OUT_OF_SCOPE_VALUE,
    label: OUT_OF_SCOPE_LABEL,
    wasCustom: false,
    outOfScope: true,
    index: index + 1,
  };
}
