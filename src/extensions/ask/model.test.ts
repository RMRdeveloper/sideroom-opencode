import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type AskParams,
  AskParamsSchema,
  CUSTOM_LABEL,
  CUSTOM_VALUE,
  formatAnswerLines,
  MULTIPLE_SELECTION_MODE,
  normalizeNote,
  normalizeQuestions,
  NOTE_PREFIX,
  OUT_OF_SCOPE_LABEL,
  OUT_OF_SCOPE_VALUE,
  parseAskParams,
  prepareAskArguments,
  renderOptions,
  SINGLE_SELECTION_MODE,
  TOOL_NAME,
  UI_UNAVAILABLE,
} from './model.ts';

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 4;
const MAX_TAB_LABEL_LENGTH = 16;
const MAX_OPTION_LABEL_LENGTH = 60;

function sampleParams(): AskParams {
  return {
    questions: [
      {
        id: 'scope',
        label: 'Scope',
        prompt: 'Who should receive the first rollout?',
        options: [
          {
            value: 'pilot',
            label: 'Pilot with one team',
            description: 'Limits blast radius',
          },
          { value: 'all', label: 'Roll out to every team now' },
        ],
        recommendationIndex: 0,
      },
      {
        id: 'store',
        prompt: 'Where should sessions live?',
        options: [
          { value: 'memory', label: 'Keep in-memory sessions' },
          { value: 'db', label: 'Add a database table' },
          { value: 'redis', label: 'Use Redis to survive restarts' },
        ],
        recommendationIndex: 2,
      },
    ],
  };
}

test('rejects an empty batch, duplicate ids, short option lists, and a bad recommendationIndex', () => {
  const empty = parseAskParams({ questions: [] });
  assert.equal(empty.ok, false);
  if (!empty.ok) {
    assert.equal(
      empty.message,
      'Error: No questions were sent. Send 1 to 4 questions in this call.',
    );
  }

  const [first] = sampleParams().questions;
  assert.ok(first);
  const duplicate = parseAskParams({
    questions: [first, { ...first, prompt: 'Again' }],
  });
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) {
    assert.match(duplicate.message, /Two questions use the id 'scope'/);
  }

  const short = parseAskParams({
    questions: [
      {
        ...first,
        options: [first.options[0] ?? { value: 'only', label: 'Only' }],
      },
    ],
  });
  assert.equal(short.ok, false);
  if (!short.ok) {
    assert.match(short.message, /fewer than two options/);
  }

  const outOfRange = parseAskParams({
    questions: [{ ...first, recommendationIndex: 2 }],
  });
  assert.equal(outOfRange.ok, false);
  if (!outOfRange.ok) {
    assert.match(
      outOfRange.message,
      /recommendationIndex 2 points past the last option/,
    );
  }

  const parsed = parseAskParams(sampleParams());
  assert.equal(parsed.ok, true);
});

test('accepts input at every questionnaire batch limit', () => {
  const parsedBoundary = parseAskParams({
    questions: Array.from({ length: MAX_QUESTIONS }, (_, questionIndex) => ({
      id: `question-${String(questionIndex + 1)}`,
      label: 'L'.repeat(MAX_TAB_LABEL_LENGTH),
      prompt: 'Choose an option',
      options: Array.from({ length: MAX_OPTIONS }, (_, optionIndex) => ({
        value: `option-${String(optionIndex + 1)}`,
        label: 'O'.repeat(MAX_OPTION_LABEL_LENGTH),
      })),
      recommendationIndex: MAX_OPTIONS - 1,
    })),
  });
  assert.equal(parsedBoundary.ok, true);
});

test('rejects each exceeded questionnaire batch limit explicitly', () => {
  const [sampleQuestion] = sampleParams().questions;
  assert.ok(sampleQuestion);
  const oversizedInputs: ReadonlyArray<{
    readonly input: unknown;
    readonly expectedMessage: string;
  }> = [
    {
      input: {
        questions: Array.from({ length: MAX_QUESTIONS + 1 }, (_, index) => ({
          ...sampleQuestion,
          id: `question-${String(index + 1)}`,
        })),
      },
      expectedMessage:
        'Error: This call has more than 4 questions. Split them into separate calls.',
    },
    {
      input: {
        questions: [
          {
            ...sampleQuestion,
            options: [
              ...sampleQuestion.options,
              ...Array.from(
                { length: MAX_OPTIONS - sampleQuestion.options.length + 1 },
                (_, index) => ({
                  value: `extra-${String(index + 1)}`,
                  label: `Extra ${String(index + 1)}`,
                }),
              ),
            ],
          },
        ],
      },
      expectedMessage: "Error: Question 'scope' has more than 4 options. Keep 4 or fewer.",
    },
    {
      input: {
        questions: [
          {
            ...sampleQuestion,
            label: 'L'.repeat(MAX_TAB_LABEL_LENGTH + 1),
          },
        ],
      },
      expectedMessage:
        "Error: The tab label of question 'scope' is longer than 16 characters. Shorten it.",
    },
    {
      input: {
        questions: [
          {
            ...sampleQuestion,
            options: [
              {
                ...sampleQuestion.options[0],
                label: 'O'.repeat(MAX_OPTION_LABEL_LENGTH + 1),
              },
              sampleQuestion.options[1],
            ],
          },
        ],
      },
      expectedMessage:
        "Error: Option 1 of question 'scope' has a label longer than 60 characters. Shorten it.",
    },
  ];

  for (const { input, expectedMessage } of oversizedInputs) {
    const parsedInput = parseAskParams(input);
    assert.equal(parsedInput.ok, false);
    if (!parsedInput.ok) {
      assert.equal(parsedInput.message, expectedMessage);
    }
  }
});

test('keeps the recommended option label intact and always appends Out of scope and a custom answer', () => {
  const parsed = parseAskParams(sampleParams());
  assert.equal(parsed.ok, true);
  if (!parsed.ok) {
    return;
  }
  const [scope, store] = parsed.questions;
  assert.ok(scope);
  assert.ok(store);
  assert.deepEqual(
    renderOptions(scope).map((option) => ({
      value: option.value,
      label: option.label,
      isRecommended: option.isRecommended === true,
      isOutOfScope: option.isOutOfScope === true,
      isOther: option.isOther === true,
    })),
    [
      {
        value: 'pilot',
        label: 'Pilot with one team',
        isRecommended: true,
        isOutOfScope: false,
        isOther: false,
      },
      {
        value: 'all',
        label: 'Roll out to every team now',
        isRecommended: false,
        isOutOfScope: false,
        isOther: false,
      },
      {
        value: OUT_OF_SCOPE_LABEL,
        label: OUT_OF_SCOPE_LABEL,
        isRecommended: false,
        isOutOfScope: true,
        isOther: false,
      },
      {
        value: CUSTOM_VALUE,
        label: CUSTOM_LABEL,
        isRecommended: false,
        isOutOfScope: false,
        isOther: true,
      },
    ],
  );
  assert.equal(store.label, 'Q2');
  assert.equal(renderOptions(store)[2]?.isRecommended, true);
});

test('formats selected, recommended, custom, and out-of-scope answers for the model', () => {
  const questions = normalizeQuestions(sampleParams().questions);
  const lines = formatAnswerLines({
    questions,
    answers: [
      {
        id: 'scope',
        value: 'pilot',
        label: 'Pilot with one team',
        wasCustom: false,
        outOfScope: false,
        index: 1,
      },
      {
        id: 'store',
        value: 'ship next week',
        label: 'ship next week',
        wasCustom: true,
        outOfScope: false,
        index: 5,
      },
    ],
  });
  assert.deepEqual(lines, [
    'Scope: user selected: 1. Pilot with one team',
    'Q2: user wrote: ship next week',
  ]);
  assert.equal(
    formatAnswerLines({
      questions,
      answers: [
        {
          id: 'scope',
          value: OUT_OF_SCOPE_LABEL,
          label: OUT_OF_SCOPE_LABEL,
          wasCustom: false,
          outOfScope: true,
          index: 3,
        },
      ],
    })[0],
    'Scope: Out of scope',
  );
});

test('decodes JSON-string questions and options then applies the strict schema', () => {
  const native = sampleParams();
  const fromQuestions = parseAskParams({
    questions: JSON.stringify(native.questions),
  });
  assert.equal(fromQuestions.ok, true);
  if (!fromQuestions.ok) {
    return;
  }
  assert.deepEqual(
    fromQuestions.questions,
    normalizeQuestions(native.questions),
  );

  const [first] = native.questions;
  assert.ok(first);
  const fromOptions = parseAskParams({
    questions: [{ ...first, options: JSON.stringify(first.options) }],
  });
  assert.equal(fromOptions.ok, true);
  if (!fromOptions.ok) {
    return;
  }
  assert.deepEqual(fromOptions.questions[0]?.options, first.options);

  assert.equal(prepareAskArguments(native), native);
  assert.deepEqual(
    prepareAskArguments({ questions: JSON.stringify(native.questions) }),
    native,
  );
});

test('still rejects invalid JSON strings and decoded values that fail the schema', () => {
  const [first] = sampleParams().questions;
  assert.ok(first);
  const cases: unknown[] = [
    { questions: '[{' },
    { questions: '{}' },
    { questions: JSON.stringify([{ id: 'scope' }]) },
    {
      questions: [
        {
          ...first,
          options: JSON.stringify([{ value: 'only', label: 'Only' }]),
        },
      ],
    },
    { questions: JSON.stringify([]) },
  ];

  for (const params of cases) {
    const parsed = parseAskParams(params);
    assert.equal(parsed.ok, false);
  }
});

test('parses a multiple-selection question and marks every recommendation', () => {
  const parsed = parseAskParams({
    questions: [
      {
        id: 'concerns',
        label: 'Concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: [
          { value: 'perf', label: 'Performance' },
          { value: 'a11y', label: 'Accessibility' },
        ],
        recommendedIndices: [1],
      },
    ],
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) {
    return;
  }
  const [question] = parsed.questions;
  assert.ok(question);
  assert.equal(question.selectionMode, 'multiple');
  assert.deepEqual(question.recommendedIndices, [1]);
  assert.equal(renderOptions(question)[0]?.isRecommended, false);
  assert.equal(renderOptions(question)[1]?.isRecommended, true);
});

test('rejects a recommendation field that does not match the selection mode', () => {
  const singleOptions = [
    { value: 'pilot', label: 'Pilot with one team' },
    { value: 'all', label: 'Roll out to every team now' },
  ];
  const cases: ReadonlyArray<{
    readonly question: Record<string, unknown>;
    readonly expectedMessage: string;
  }> = [
    {
      question: {
        id: 'scope',
        prompt: 'Who should receive the first rollout?',
        options: singleOptions,
      },
      expectedMessage:
        "Error: Question 'scope' has no recommendationIndex. A single-selection question needs the index of the option you recommend.",
    },
    {
      question: {
        id: 'scope',
        prompt: 'Who should receive the first rollout?',
        options: singleOptions,
        recommendationIndex: 0,
        recommendedIndices: [0],
      },
      expectedMessage:
        "Error: Question 'scope' is single-selection and includes recommendedIndices. Send recommendationIndex instead.",
    },
    {
      question: {
        id: 'concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: singleOptions,
      },
      expectedMessage:
        "Error: Question 'concerns' is multiple-selection and includes no recommendedIndices. List the indexes to recommend, at least one.",
    },
    {
      question: {
        id: 'concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: singleOptions,
        recommendationIndex: 0,
        recommendedIndices: [0],
      },
      expectedMessage:
        "Error: Question 'concerns' is multiple-selection and includes recommendationIndex. Send recommendedIndices instead.",
    },
    {
      question: {
        id: 'concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: singleOptions,
        recommendedIndices: [2],
      },
      expectedMessage:
        "Error: recommendedIndices 2 points past the last option of question 'concerns', which has 2 options. Use indexes from 0 to 1.",
    },
    {
      question: {
        id: 'concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: singleOptions,
        recommendedIndices: [3],
      },
      expectedMessage:
        "Error: recommendedIndices 3 points past the last option of question 'concerns', which has 2 options. Use indexes from 0 to 1.",
    },
  ];

  for (const { question, expectedMessage } of cases) {
    const parsed = parseAskParams({ questions: [question] });
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.message, expectedMessage);
    }
  }
});

test('rejects an empty recommendedIndices list with a specific message', () => {
  const parsed = parseAskParams({
    questions: [
      {
        id: 'concerns',
        prompt: 'Which concerns should the plan cover?',
        selectionMode: 'multiple',
        options: [
          { value: 'perf', label: 'Performance' },
          { value: 'a11y', label: 'Accessibility' },
        ],
        recommendedIndices: [],
      },
    ],
  });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(
      parsed.message,
      "Error: Question 'concerns' marks no recommended option. Include at least one index in recommendedIndices.",
    );
  }
});

test('appends the user note after the answers', () => {
  const questions = normalizeQuestions(sampleParams().questions);
  const lines = formatAnswerLines({
    questions,
    answers: [
      {
        id: 'scope',
        value: 'pilot',
        label: 'Pilot with one team',
        wasCustom: false,
        outOfScope: false,
        index: 1,
      },
    ],
    note: '  We only have one team ready.\nStart there.  ',
  });

  assert.deepEqual(lines, [
    'Scope: user selected: 1. Pilot with one team',
    'Note: We only have one team ready.\nStart there.',
  ]);
});

test('drops a note that holds only whitespace', () => {
  const questions = normalizeQuestions(sampleParams().questions);
  const lines = formatAnswerLines({
    questions,
    answers: [],
    note: '   \n ',
  });

  assert.deepEqual(lines, []);
  assert.equal(normalizeNote('   \n '), undefined);
  assert.equal(normalizeNote('  keep me  '), 'keep me');
});

test('formats every selection of a multiple-selection answer', () => {
  const questions = normalizeQuestions([
    {
      id: 'concerns',
      label: 'Concerns',
      prompt: 'Which concerns should the plan cover?',
      selectionMode: 'multiple',
      options: [
        { value: 'perf', label: 'Performance' },
        { value: 'a11y', label: 'Accessibility' },
      ],
      recommendedIndices: [0, 1],
    },
  ]);
  const lines = formatAnswerLines({
    questions,
    answers: [
      {
        id: 'concerns',
        value: 'perf',
        label: 'Performance',
        wasCustom: false,
        outOfScope: false,
        index: 1,
        selections: [
          { value: 'perf', label: 'Performance', index: 1 },
          { value: 'a11y', label: 'Accessibility', index: 2 },
        ],
      },
    ],
  });
  assert.deepEqual(lines, [
    'Concerns: user selected: 1. Performance, 2. Accessibility',
  ]);
  assert.deepEqual(
    formatAnswerLines({
      questions,
      answers: [
        {
          id: 'concerns',
          value: 'perf',
          label: 'Performance',
          wasCustom: false,
          outOfScope: false,
          index: 4,
          selections: [],
        },
        {
          id: 'concerns',
          value: 'perf',
          label: 'Performance',
          wasCustom: false,
          outOfScope: false,
          selections: [],
        },
      ],
    }),
    ['Concerns: user selected: 4. Performance', 'Concerns: user selected: Performance'],
  );
});

test('normalizes non-object arguments and non-JSON values safely', () => {
  assert.equal(prepareAskArguments(null), null);
  assert.equal(prepareAskArguments('text'), 'text');
  assert.equal(prepareAskArguments(42), 42);
  assert.equal(prepareAskArguments(true), true);
  assert.equal(prepareAskArguments(Symbol('s')), null);
  assert.equal(prepareAskArguments(1n), null);
  assert.deepEqual(
    prepareAskArguments([null, 'x', 2, false, undefined, () => {}]),
    [null, 'x', 2, false, null, null],
  );
});

test('exposes stable constants and strict questionnaire schema metadata', () => {
  assert.equal(TOOL_NAME, 'sideroom_ask');
  assert.equal(OUT_OF_SCOPE_VALUE, 'Out of scope');
  assert.equal(OUT_OF_SCOPE_LABEL, 'Out of scope');
  assert.equal(CUSTOM_VALUE, '__other__');
  assert.equal(CUSTOM_LABEL, 'Write a custom answer');
  assert.equal(
    UI_UNAVAILABLE,
    'Error: These questions need the interactive window, and this run has none. Ask the user in ordinary conversation instead, or run OpenCode in the TUI and try again.',
  );
  assert.equal(SINGLE_SELECTION_MODE, 'single');
  assert.equal(MULTIPLE_SELECTION_MODE, 'multiple');
  assert.equal(NOTE_PREFIX, 'Note: ');
  assert.deepEqual(JSON.parse(JSON.stringify(AskParamsSchema)), {
    type: 'object',
    required: ['questions'],
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'prompt', 'options'],
          properties: {
            id: {
              type: 'string',
              description: 'Unique identifier for this question',
            },
            label: {
              type: 'string',
              maxLength: 16,
              description:
                "Short tab label, at most 16 characters, for example 'Scope' (defaults to Q1, Q2)",
            },
            prompt: {
              type: 'string',
              description: 'The full question the user reads',
            },
            options: {
              type: 'array',
              items: {
                type: 'object',
                required: ['value', 'label'],
                properties: {
                  value: {
                    type: 'string',
                    description: 'The value returned when selected',
                  },
                  label: {
                    type: 'string',
                    maxLength: 60,
                    description:
                      'Label shown for this option, at most 60 characters',
                  },
                  description: {
                    type: 'string',
                    description:
                      'Optional line under the label that helps the user decide',
                  },
                },
              },
              minItems: 2,
              maxItems: 4,
              description: 'Two to 4 mutually exclusive options',
            },
            selectionMode: {
              anyOf: [
                { type: 'string', const: 'single' },
                { type: 'string', const: 'multiple' },
              ],
              description:
                "'single' (default) answers with one option; 'multiple' answers with one or more",
            },
            recommendationIndex: {
              type: 'integer',
              minimum: 0,
              description:
                "Required for a 'single' question: the index of the option you recommend",
            },
            recommendedIndices: {
              type: 'array',
              items: { type: 'integer', minimum: 0 },
              minItems: 1,
              description:
                "Required for a 'multiple' question: the indexes of the options you recommend, at least one",
            },
          },
        },
        minItems: 1,
        maxItems: 4,
        description: 'One to 4 questions to ask the user in this batch',
      },
    },
  });
});

test('fills default labels and normalizes missing recommendation fields', () => {
  const options = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ];
  const questions = normalizeQuestions([
    { id: 'one', prompt: 'First', options, recommendationIndex: 1 },
    { id: 'two', label: '  ', prompt: 'Second', options },
    {
      id: 'three',
      label: 'Third',
      prompt: 'Third',
      options,
      selectionMode: 'multiple',
      recommendedIndices: [1],
    },
  ] as AskParams['questions']);
  assert.deepEqual(
    questions.map((question) => ({
      id: question.id,
      label: question.label,
      mode: question.selectionMode,
      recommended: question.recommendedIndices,
    })),
    [
      { id: 'one', label: 'Q1', mode: 'single', recommended: [1] },
      { id: 'two', label: 'Q2', mode: 'single', recommended: [] },
      { id: 'three', label: 'Third', mode: 'multiple', recommended: [1] },
    ],
  );
});

test('formats missing-question, plain, and note-free answers safely', () => {
  assert.deepEqual(
    formatAnswerLines({
      questions: [],
      answers: [
        {
          id: 'missing-out',
          value: OUT_OF_SCOPE_VALUE,
          label: OUT_OF_SCOPE_LABEL,
          wasCustom: false,
          outOfScope: true,
        },
        {
          id: 'missing-custom',
          value: 'custom',
          label: 'custom text',
          wasCustom: true,
          outOfScope: false,
        },
        {
          id: 'missing-plain',
          value: 'a',
          label: 'Option A',
          wasCustom: false,
          outOfScope: false,
        },
      ],
    }),
    [
      'missing-out: Out of scope',
      'missing-custom: user wrote: custom text',
      'missing-plain: user selected: Option A',
    ],
  );
  assert.deepEqual(
    formatAnswerLines({
      questions: [],
      answers: [],
      note: '   ',
    }),
    [],
  );
  assert.deepEqual(
    formatAnswerLines({
      questions: [],
      answers: [],
      note: '  remember this  ',
    }),
    ['Note: remember this'],
  );
});

test('refuses non-object and invalid wire payloads with the fallback schema message', () => {
  const fallback =
    'Error: The sideroom_ask call does not match the schema. Send 1 to 4 questions, each with an id, a prompt, 2 to 4 options and a recommendation.';
  assert.equal(parseAskParams(null).ok, false);
  assert.equal(parseAskParams('text').ok, false);
  assert.equal(parseAskParams(42).ok, false);
  assert.equal(parseAskParams({ questions: 'not-json' }).ok, false);
  assert.equal(parseAskParams({ questions: [{}] }).ok, false);
  const invalid = parseAskParams({ questions: [null] });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.message, fallback);
  }
  const invalidWire = parseAskParams({
    questions: [{ id: 'q', prompt: 'p', options: 'not-json' }],
  });
  assert.equal(invalidWire.ok, false);
  assert.deepEqual(prepareAskArguments(undefined), null);
  assert.deepEqual(prepareAskArguments([1, undefined]), [1, null]);
  assert.deepEqual(prepareAskArguments({ nested: undefined }), {
    nested: undefined,
  });
  const encoded = JSON.stringify({
    questions: [
      {
        id: 'q',
        prompt: 'Pick',
        options: JSON.stringify([
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]),
        recommendationIndex: 0,
      },
    ],
  });
  const valid = parseAskParams({
    questions: JSON.parse(encoded).questions,
  });
  assert.equal(valid.ok, true);
});
