import { For, Show, createMemo, createSignal } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import type { ResolvedTheme } from '@opencode/theme/tui';
import {
  type AskAnswer,
  type AskQuestion,
  type AskResult,
  type RenderOption,
  MULTIPLE_SELECTION_MODE,
  normalizeNote,
} from '../extensions/ask/model.ts';
import {
  askAllAnswered,
  askEditorText,
  askOptionsAt,
  askQuestionAt,
  askSelectedIndices,
  type AskIntent,
  type AskState,
  initialAskState,
  reduceAsk,
  SUBMIT_ROW,
} from '../extensions/ask/state.ts';
import {
  ModalFooter,
  ModalHeader,
  type ModalHint,
} from './modal-chrome.tsx';
import {
  digitOptionIndex,
  formatAnswerSummary,
} from './view-models.ts';

export interface AskDialogProps {
  readonly theme: ResolvedTheme;
  readonly questions: readonly AskQuestion[];
  readonly onFinish: (result: AskResult) => void;
}

interface ChooseOptionInput {
  readonly question: AskQuestion;
  readonly option: RenderOption;
  readonly index: number;
}

interface OptionSelectionInput {
  readonly answer: AskAnswer | undefined;
  readonly option: RenderOption;
  readonly optionIndex: number;
}

interface DialogHeaderView {
  readonly title: string;
  readonly meta?: string;
  readonly subtitle?: string;
}

export function AskDialog(props: AskDialogProps) {
  const [state, setState] = createSignal<AskState>(
    initialAskState(props.questions),
  );
  const [textDraft, setTextDraft] = createSignal('');

  const applyIntent = (intent: AskIntent) => {
    const previous = state();
    const outcome = reduceAsk({
      state: previous,
      intent,
      questions: props.questions,
    });
    setState(outcome.state);
    if (previous.editor === null && outcome.state.editor !== null) {
      setTextDraft(askEditorText(outcome.state, props.questions));
    }
    if (outcome.effect.kind === 'finish') {
      const note = normalizeNote(outcome.state.note);
      const answers = props.questions
        .map((question) => outcome.state.answers.get(question.id))
        .filter((answer) => answer !== undefined);
      props.onFinish({
        questions: props.questions,
        answers,
        ...(note !== undefined ? { note } : {}),
        cancelled: outcome.effect.cancelled,
      });
    }
  };

  const isReview = createMemo(() => state().tab === props.questions.length);
  const currentQuestion = createMemo(() =>
    askQuestionAt(state(), props.questions),
  );
  const currentOptions = createMemo(() =>
    askOptionsAt(state(), props.questions),
  );
  const selectedIndices = createMemo(() =>
    askSelectedIndices(state(), props.questions),
  );
  const answeredCount = createMemo(
    () => props.questions.filter((question) => state().answers.has(question.id)).length,
  );
  const allAnswered = createMemo(() =>
    askAllAnswered(state(), props.questions),
  );
  const missingLabels = createMemo(() =>
    props.questions
      .filter((question) => !state().answers.has(question.id))
      .map((question) => question.label)
      .join(', '),
  );
  const sendFocused = () => state().submitRow === SUBMIT_ROW.send;
  const noteFocused = () => state().submitRow === SUBMIT_ROW.note;

  const header = createMemo<DialogHeaderView>(() => {
    const current = state();
    if (current.editor !== null) {
      const target = current.editor;
      if (target.kind === 'note') {
        return {
          title: 'Add a note',
          subtitle: 'Optional note sent together with the answers.',
        };
      }
      const active = props.questions.find(
        (question) => question.id === target.questionId,
      );
      return {
        title: 'Custom answer',
        subtitle: active?.prompt ?? '',
      };
    }
    if (current.tab === props.questions.length) {
      return {
        title: 'Review answers',
        meta: `${String(answeredCount())} of ${String(props.questions.length)} answered`,
        subtitle: allAnswered()
          ? 'Check the answers, then send them together.'
          : 'Answer every question before sending.',
      };
    }
    const question = props.questions[current.tab];
    const subtitle =
      question?.selectionMode === MULTIPLE_SELECTION_MODE
        ? 'Choose one or more options.'
        : 'Choose one option.';
    if (props.questions.length === 1) {
      return { title: 'Question', subtitle };
    }
    return {
      title: 'Questions',
      meta: `${String(current.tab + 1)} of ${String(props.questions.length)}`,
      subtitle,
    };
  });

  const footerHints = createMemo<readonly ModalHint[]>(() => {
    const current = state();
    if (current.editor !== null) {
      return [
        { key: 'Enter', label: 'save' },
        { key: 'Esc', label: 'back' },
      ];
    }
    if (current.tab === props.questions.length) {
      const actionLabel = (() => {
        if (current.submitRow === SUBMIT_ROW.note) {
          return normalizeNote(current.note) === undefined
            ? 'add note'
            : 'edit note';
        }
        if (allAnswered()) {
          return 'send';
        }
        return 'choose';
      })();
      return [
        { key: '↑↓', label: 'move' },
        { key: 'Enter', label: actionLabel },
        { key: 'Tab', label: 'questions' },
        { key: 'Esc', label: 'cancel' },
      ];
    }
    if (currentQuestion()?.selectionMode === MULTIPLE_SELECTION_MODE) {
      return [
        { key: '↑↓', label: 'move' },
        { key: 'Space', label: 'toggle' },
        { key: 'Enter', label: 'confirm' },
        { key: 'Tab', label: 'next' },
        { key: 'Esc', label: 'cancel' },
      ];
    }
    return [
      { key: '↑↓', label: 'move' },
      { key: 'Enter', label: 'choose' },
      { key: 'Tab', label: 'next' },
      { key: 'Esc', label: 'cancel' },
    ];
  });

  const selectTab = (target: number) => {
    const current = state().tab;
    if (target === current) {
      return;
    }
    const total = props.questions.length + 1;
    const steps = (target - current + total) % total;
    for (let step = 0; step < steps; step += 1) {
      applyIntent({ kind: 'cycleTab', delta: 1 });
    }
  };

  const closeDialog = () => {
    if (state().editor !== null) {
      applyIntent({ kind: 'closeEditor' });
      return;
    }
    applyIntent({ kind: 'finish', cancelled: true });
  };

  const chooseOption = ({ question, option, index }: ChooseOptionInput) => {
    if (
      question.selectionMode === MULTIPLE_SELECTION_MODE &&
      option.isOther !== true &&
      option.isOutOfScope !== true
    ) {
      applyIntent({ kind: 'toggle', index });
      return;
    }
    applyIntent({ kind: 'choose', index });
  };

  useKeyboard((key) => {
    const current = state();
    if (current.editor !== null) {
      if (key.name === 'escape') {
        applyIntent({ kind: 'closeEditor' });
        return;
      }
      if (key.name === 'return') {
        applyIntent({ kind: 'saveEditor', text: textDraft() });
        return;
      }
      if (key.name === 'backspace') {
        setTextDraft((value) => value.slice(0, -1));
        return;
      }
      if (
        typeof key.sequence === 'string' &&
        key.sequence.length === 1 &&
        !key.ctrl &&
        !key.meta
      ) {
        setTextDraft((value) => `${value}${key.sequence}`);
      }
      return;
    }
    if (key.name === 'escape') {
      applyIntent({ kind: 'finish', cancelled: true });
      return;
    }
    if (key.name === 'up' || key.name === 'k') {
      applyIntent({ kind: 'move', delta: -1 });
      return;
    }
    if (key.name === 'down' || key.name === 'j') {
      applyIntent({ kind: 'move', delta: 1 });
      return;
    }
    if (key.name === 'left' || (key.name === 'tab' && key.shift)) {
      applyIntent({ kind: 'cycleTab', delta: -1 });
      return;
    }
    if (key.name === 'right' || key.name === 'tab') {
      applyIntent({ kind: 'cycleTab', delta: 1 });
      return;
    }
    if (key.name === 'space') {
      if (current.tab === props.questions.length) {
        applyIntent({ kind: 'choose', index: current.submitRow });
        return;
      }
      if (
        currentQuestion()?.selectionMode === MULTIPLE_SELECTION_MODE
      ) {
        applyIntent({ kind: 'toggle', index: current.optionIndex });
      }
      return;
    }
    if (key.name === 'return') {
      applyIntent({ kind: 'confirm' });
      return;
    }
    if (
      typeof key.sequence === 'string' &&
      !key.ctrl &&
      !key.meta
    ) {
      const digitIndex = digitOptionIndex(
        key.sequence,
        currentOptions().length,
      );
      if (digitIndex !== undefined && currentQuestion() !== undefined) {
        if (
          currentQuestion()?.selectionMode === MULTIPLE_SELECTION_MODE
        ) {
          applyIntent({ kind: 'toggle', index: digitIndex });
          return;
        }
        applyIntent({ kind: 'choose', index: digitIndex });
      }
    }
  });

  const sendTextColor = () => {
    if (!allAnswered()) {
      return sendFocused()
        ? props.theme.text.feedback.warning.base
        : props.theme.text.faint;
    }
    if (sendFocused()) {
      return props.theme.text.action.primary.focused;
    }
    return props.theme.text.action.primary.base;
  };

  const sendBackground = () => {
    if (!sendFocused()) {
      return undefined;
    }
    if (!allAnswered()) {
      return props.theme.background.raised.high;
    }
    return props.theme.background.action.primary.focused;
  };

  return (
    <box
      flexDirection="column"
      paddingLeft={3}
      paddingRight={3}
      paddingBottom={1}
      gap={1}
    >
      <ModalHeader
        theme={props.theme}
        title={header().title}
        meta={header().meta}
        subtitle={header().subtitle}
        closeLabel={state().editor !== null ? 'esc back' : 'esc'}
        onClose={closeDialog}
      />

      <Show when={props.questions.length > 1}>
        <box flexDirection="row" flexWrap="wrap" gap={1}>
          <For each={props.questions}>
            {(question, index) => {
              const answered = () => state().answers.has(question.id);
              const active = () => state().tab === index();
              const color = () => {
                if (active()) {
                  return props.theme.text.action.primary.focused;
                }
                if (answered()) {
                  return props.theme.text.feedback.success.base;
                }
                return props.theme.text.muted;
              };
              return (
                <box
                  flexDirection="row"
                  gap={1}
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={
                    active()
                      ? props.theme.background.action.primary.focused
                      : undefined
                  }
                  onMouseUp={() => selectTab(index())}
                >
                  <text fg={color()}>
                    {`${answered() ? '✓' : '○'} ${question.label}`}
                  </text>
                </box>
              );
            }}
          </For>
          <box
            flexDirection="row"
            gap={1}
            paddingLeft={1}
            paddingRight={1}
            backgroundColor={
              isReview()
                ? props.theme.background.action.primary.focused
                : undefined
            }
            onMouseUp={() => selectTab(props.questions.length)}
          >
            <text
              fg={
                isReview()
                  ? props.theme.text.action.primary.focused
                  : allAnswered()
                    ? props.theme.text.feedback.success.base
                    : props.theme.text.muted
              }
            >
              {`${allAnswered() ? '✓' : '○'} Submit`}
            </text>
          </box>
        </box>
      </Show>

      <Show when={state().editor}>
        {(editor) => (
          <box flexDirection="column" gap={1}>
            <box
              border={['top', 'right', 'bottom', 'left']}
              borderColor={props.theme.text.action.primary.base}
              paddingLeft={1}
              paddingRight={1}
              paddingTop={1}
              paddingBottom={1}
              backgroundColor={props.theme.background.raised.base}
            >
              <Show
                when={textDraft().length > 0}
                fallback={
                  <text fg={props.theme.text.faint}>
                    {editor().kind === 'note'
                      ? 'Write an optional note...'
                      : 'Write your answer...'}
                  </text>
                }
              >
                <text fg={props.theme.text.base} wrapMode="word">
                  {`${textDraft()}▌`}
                </text>
              </Show>
            </box>
          </box>
        )}
      </Show>

      <Show when={state().editor === null && !isReview()}>
        <Show when={currentQuestion()}>
          {(question) => (
            <box flexDirection="column" gap={1}>
              <text fg={props.theme.text.base} wrapMode="word">
                <strong>{question().prompt}</strong>
              </text>
              <Show when={state().answers.get(question().id)}>
                {(answer) => (
                  <text fg={props.theme.text.muted} wrapMode="word">
                    {`Current answer: ${formatAnswerSummary(answer())}`}
                  </text>
                )}
              </Show>
              <box flexDirection="column">
                <For each={currentOptions()}>
                  {(option, index) => {
                    const focused = () => state().optionIndex === index();
                    const selected = () =>
                      isOptionSelected({
                        answer: state().answers.get(question().id),
                        option,
                        optionIndex: index(),
                      });
                    const isMultiple = () =>
                      question().selectionMode === MULTIPLE_SELECTION_MODE;
                    const selectionMark = () => {
                      if (isMultiple()) {
                        if (option.isOther || option.isOutOfScope) {
                          return '   ';
                        }
                        return selected() ? '[x]' : '[ ]';
                      }
                      return selected() ? '●' : '○';
                    };
                    const labelColor = () => {
                      if (focused()) {
                        return props.theme.text.action.primary.focused;
                      }
                      if (selected()) {
                        return props.theme.text.feedback.success.base;
                      }
                      return props.theme.text.base;
                    };
                    const mutedColor = () =>
                      focused()
                        ? props.theme.text.action.primary.focused
                        : props.theme.text.muted;
                    return (
                      <box
                        flexDirection="column"
                        marginTop={option.isOutOfScope ? 1 : 0}
                        paddingLeft={1}
                        paddingRight={1}
                        backgroundColor={
                          focused()
                            ? props.theme.background.action.primary.focused
                            : undefined
                        }
                        onMouseUp={() =>
                          chooseOption({
                            question: question(),
                            option,
                            index: index(),
                          })
                        }
                      >
                        <box flexDirection="row" gap={1}>
                          <text
                            fg={
                              focused()
                                ? props.theme.text.action.primary.focused
                                : props.theme.text.faint
                            }
                          >
                            {focused() ? '▸' : ' '}
                          </text>
                          <text fg={mutedColor()}>
                            {`${String(index() + 1)}.`}
                          </text>
                          <text fg={labelColor()}>{selectionMark()}</text>
                          <box flexGrow={1} minWidth={0}>
                            <text fg={labelColor()} wrapMode="word">
                              {option.label}
                            </text>
                          </box>
                          <Show when={option.isRecommended}>
                            <box flexShrink={0}>
                              <text
                                fg={
                                  focused()
                                    ? props.theme.text.action.primary.focused
                                    : props.theme.text.feedback.success.base
                                }
                              >
                                <strong>{'★ recommended'}</strong>
                              </text>
                            </box>
                          </Show>
                        </box>
                        <Show when={option.description}>
                          {(description) => (
                            <box
                              paddingLeft={
                                question().selectionMode ===
                                MULTIPLE_SELECTION_MODE
                                  ? 9
                                  : 7
                              }
                            >
                              <text fg={mutedColor()} wrapMode="word">
                                {description()}
                              </text>
                            </box>
                          )}
                        </Show>
                      </box>
                    );
                  }}
                </For>
              </box>
              <Show
                when={
                  question().selectionMode === MULTIPLE_SELECTION_MODE &&
                  selectedIndices().length === 0
                }
              >
                <text fg={props.theme.text.feedback.warning.base}>
                  Select at least one option.
                </text>
              </Show>
            </box>
          )}
        </Show>
      </Show>

      <Show when={state().editor === null && isReview()}>
        <box flexDirection="column" gap={1}>
          <box flexDirection="column" gap={1}>
            <For each={props.questions}>
              {(question) => {
                const answer = () => state().answers.get(question.id);
                const answered = () => answer() !== undefined;
                return (
                  <box
                    flexDirection="row"
                    gap={1}
                    paddingLeft={1}
                    paddingRight={1}
                  >
                    <text
                      fg={
                        answered()
                          ? props.theme.text.feedback.success.base
                          : props.theme.text.feedback.warning.base
                      }
                    >
                      <strong>{answered() ? '✓' : '○'}</strong>
                    </text>
                    <box
                      flexDirection="column"
                      flexGrow={1}
                      minWidth={0}
                    >
                      <text fg={props.theme.text.muted}>
                        {question.label}
                      </text>
                      <Show
                        when={answer()}
                        fallback={
                          <text fg={props.theme.text.feedback.warning.base}>
                            Not answered yet
                          </text>
                        }
                      >
                        {(saved) => (
                          <text
                            fg={props.theme.text.base}
                            wrapMode="word"
                          >
                            {formatAnswerSummary(saved())}
                          </text>
                        )}
                      </Show>
                    </box>
                  </box>
                );
              }}
            </For>
          </box>
          <Show when={normalizeNote(state().note) !== undefined}>
            <box
              flexDirection="row"
              gap={1}
              paddingLeft={1}
              paddingRight={1}
            >
              <text fg={props.theme.text.feedback.info.base}>✎</text>
              <box flexDirection="column" flexGrow={1} minWidth={0}>
                <text fg={props.theme.text.muted}>Note</text>
                <text fg={props.theme.text.base} wrapMode="word">
                  {normalizeNote(state().note) ?? ''}
                </text>
              </box>
            </box>
          </Show>
          <box flexDirection="column">
            <box
              flexDirection="row"
              gap={1}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={sendBackground()}
              onMouseUp={() =>
                applyIntent({ kind: 'choose', index: SUBMIT_ROW.send })
              }
            >
              <text fg={sendTextColor()}>
                {sendFocused() ? '▸' : ' '}
              </text>
              <text fg={sendTextColor()}>
                <strong>Send answers</strong>
              </text>
            </box>
            <box
              flexDirection="row"
              gap={1}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={
                noteFocused()
                  ? props.theme.background.action.primary.focused
                  : undefined
              }
              onMouseUp={() =>
                applyIntent({ kind: 'choose', index: SUBMIT_ROW.note })
              }
            >
              <text
                fg={
                  noteFocused()
                    ? props.theme.text.action.primary.focused
                    : props.theme.text.base
                }
              >
                {noteFocused() ? '▸' : ' '}
              </text>
              <text
                fg={
                  noteFocused()
                    ? props.theme.text.action.primary.focused
                    : props.theme.text.base
                }
              >
                {normalizeNote(state().note) === undefined
                  ? 'Add a note'
                  : 'Edit note'}
              </text>
            </box>
          </box>
          <Show when={!allAnswered()}>
            <text
              fg={props.theme.text.feedback.warning.base}
              wrapMode="word"
            >
              {`Answer ${missingLabels()} before sending.`}
            </text>
          </Show>
        </box>
      </Show>

      <ModalFooter theme={props.theme} hints={footerHints()} />
    </box>
  );
}

function isOptionSelected({
  answer,
  option,
  optionIndex,
}: OptionSelectionInput): boolean {
  if (answer === undefined) {
    return false;
  }
  if (option.isOutOfScope === true) {
    return answer.outOfScope;
  }
  if (option.isOther === true) {
    return answer.wasCustom;
  }
  if (answer.selections !== undefined) {
    return answer.selections.some(
      (selection) => selection.index === optionIndex + 1,
    );
  }
  return answer.index === optionIndex + 1;
}
