import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addedLinesForEdit,
  addedLinesForWrite,
  buildFileState,
  buildRequestBody,
  findingKey,
  formatFindings,
  formatJevNotes,
  GATE_RULE_ID,
  isReviewablePath,
  isSensitivePath,
  JEV_GATE_CUTOFF,
  JEV_MODEL,
  JEV_RULES,
  MAX_STATE_BYTES,
  parseEnvelope,
  readFindings,
  readGate,
  stateFitsBudget,
  VIOLATION_PROBABILITY,
} from './model.ts';

test('asks only rules supported by the supplied evidence in one request', () => {
  const state = buildFileState('src/example.ts', 'const a = 1;\n', 'edit', []);
  const body = buildRequestBody(state);

  assert.equal(body.model, JEV_MODEL);
  assert.equal(JEV_RULES.length, 14);
  assert.equal(body.questions['dependency-direction'], undefined);
  assert.equal(body.questions.comments, undefined);
  for (const question of Object.values(body.questions)) {
    assert.equal(question.type, 'noul');
    assert.ok(question.criteria.true.length > 0);
    assert.ok(question.criteria.false.length > 0);
  }
});

test('command-query question distinguishes local accumulation from visible side effects', () => {
  const question = buildRequestBody(buildFileState('src/a.ts', '', 'edit', []))
    .questions['command-query'];
  assert.match(question?.instructions ?? '', /local collections/);
  assert.match(question?.criteria.true ?? '', /caller-visible state/);
  assert.match(question?.criteria.false ?? '', /read-only file access/);
});

test('reviews decomposition from local bodies without requiring multiple callers', () => {
  const source = [
    'function createPackingSlip(items, destination) {',
    '  return { destination, totals: calculatePackingTotals(items) };',
    '}',
    'function calculatePackingTotals(items) {',
    '  let unitCount = 0;',
    '  let weightGrams = 0;',
    '  for (const item of items) {',
    '    unitCount += item.quantity;',
    '    weightGrams += item.quantity * item.unitWeightGrams;',
    '  }',
    '  return { unitCount, weightGrams };',
    '}',
  ].join('\n');
  const state = buildFileState(
    'src/packing.ts',
    source,
    'write',
    addedLinesForWrite(undefined, source),
    [],
    true,
  );
  const request = buildRequestBody(state);
  const question = request.questions['decomposition-by-intent'];
  assert.ok(question);
  assert.equal(question.type, 'noul');
  assert.match(question.instructions, /change\.addedLines/);
  assert.match(question.instructions, /file\.body.*context\.files/);
  assert.match(question.instructions, /do not infer unseen bodies/);
  assert.match(question.instructions, /One caller is sufficient/);
  assert.match(question.instructions, /Never flag function length alone/);
  assert.match(question.instructions, /shared mutable state/);
  assert.match(question.instructions, /excessive parameters/);
  assert.match(question.instructions, /functions that must be read together/);
  assert.match(question.criteria.true, /clear independent contract/);
  assert.match(question.criteria.true, /new split demonstrably harms/);
  assert.match(question.criteria.false, /coupled steps belong together/);
  assert.match(question.criteria.false, /evidence is insufficient/);
  assert.deepEqual(request.state, state);
  assert.equal(
    JEV_RULES.some(({ id }) => id === 'decomposition-by-intent'),
    true,
  );
});

test('applies the existing cutoff and asked-question filter to decomposition notes', () => {
  const envelope = {
    model: undefined,
    answers: { 'decomposition-by-intent': { noul: VIOLATION_PROBABILITY } },
  };
  assert.deepEqual(readFindings(envelope), [
    {
      ruleId: 'decomposition-by-intent',
      probability: VIOLATION_PROBABILITY,
    },
  ]);
  assert.deepEqual(readFindings(envelope, new Set(['guard-clauses'])), []);
  assert.deepEqual(
    readFindings({
      model: undefined,
      answers: {
        'decomposition-by-intent': { noul: VIOLATION_PROBABILITY - 0.01 },
      },
    }),
    [],
  );
});

test('carries only the file and the change, never the conversation', () => {
  const state = buildFileState(
    'src/example.ts',
    'const a = 1;\n',
    'edit',
    addedLinesForWrite(undefined, 'const a = 1;\n'),
  );

  assert.deepEqual(Object.keys(state).sort(), ['change', 'context', 'file']);
  assert.deepEqual(state.context, { files: [], partial: false });
  assert.deepEqual(Object.keys(state.file).sort(), [
    'body',
    'language',
    'path',
  ]);
  assert.deepEqual(Object.keys(state.change).sort(), ['addedLines', 'kind']);
  assert.equal(state.file.language, 'typescript');
  assert.equal(state.file.path, 'src/example.ts');
});

test('computes added lines for a write and for an edit', () => {
  const written = addedLinesForWrite(
    'const a = 1;\n',
    'const a = 1;\nconst b = 2;\n',
  );
  assert.deepEqual(
    written.map((line) => line.text),
    ['const b = 2;'],
  );

  const edited = addedLinesForEdit([
    { oldText: 'const a = 1;', newText: 'const a = 2;' },
  ]);
  assert.deepEqual(
    edited.map((line) => line.text),
    ['const a = 2;'],
  );
});

test('flags only answers at or above the probability cutoff', () => {
  const atCutoff = readFindings({
    model: undefined,
    answers: { 'guard-clauses': { noul: VIOLATION_PROBABILITY } },
  });
  assert.deepEqual(atCutoff, [
    { ruleId: 'guard-clauses', probability: VIOLATION_PROBABILITY },
  ]);

  const below = readFindings({
    model: undefined,
    answers: { 'fail-fast': { noul: VIOLATION_PROBABILITY - 0.01 } },
  });
  assert.deepEqual(below, []);
});

test('treats a missing answer as no finding', () => {
  assert.deepEqual(readFindings({ model: undefined, answers: undefined }), []);
  assert.deepEqual(readFindings({ model: undefined, answers: {} }), []);
});

test('parses a well-formed envelope and refuses anything else', () => {
  const envelope = parseEnvelope(
    '{"model":"jev-1.13.0","answers":{"guard-clauses":{"type":"noul","noul":0.95}}}',
  );
  assert.equal(envelope?.model, 'jev-1.13.0');
  assert.equal(envelope?.answers?.['guard-clauses']?.noul, 0.95);

  assert.equal(parseEnvelope('not json'), undefined);
  assert.equal(parseEnvelope('[1,2]'), undefined);
  assert.equal(parseEnvelope('"text"'), undefined);
  assert.deepEqual(
    parseEnvelope('{"answers":{"a":{"noul":"x"}}}')?.answers,
    {},
  );
});

test('uses a conservative byte bound for state and questions', () => {
  const half = 'x'.repeat(MAX_STATE_BYTES / 2);
  const edited = buildFileState('src/a.ts', half, 'edit', []);
  assert.equal(stateFitsBudget(edited), true);

  const created = buildFileState(
    'src/a.ts',
    half,
    'write',
    addedLinesForWrite(undefined, half),
  );
  assert.equal(stateFitsBudget(created), false);
});

test('reviews only files in a supported language', () => {
  assert.equal(isReviewablePath('src/a.ts'), true);
  assert.equal(isReviewablePath('cmd/main.go'), true);
  assert.equal(isReviewablePath('README.md'), false);
  assert.equal(isReviewablePath('package-lock.json'), false);
  assert.equal(isReviewablePath('config.yaml'), false);
});

test('does not accept an answer to a question that was not asked', () => {
  assert.deepEqual(
    readFindings(
      { model: undefined, answers: { 'dependency-direction': { noul: 1 } } },
      new Set(['guard-clauses']),
    ),
    [],
  );
});

test('includes related rules only when there is evidence', () => {
  const state = buildFileState(
    'src/domain/order.ts',
    'import { save } from "../infra/store";\n',
    'edit',
    [{ line: 1, text: 'import { save } from "../infra/store";' }],
    [
      {
        path: 'src/infra/store.ts',
        body: 'export function save() {}',
        relation: 'imported',
      },
    ],
  );
  const questions = buildRequestBody(state).questions;
  assert.ok(questions['dependency-direction']);
  assert.equal(questions.comments, undefined);
  assert.ok(
    buildRequestBody(
      buildFileState('a.ts', '// explain intent', 'write', [
        { line: 1, text: '// explain intent' },
      ]),
    ).questions.comments,
  );
});

test('formats a note that names the rule and the probability', () => {
  const note = formatFindings('src/a.ts', [
    { ruleId: 'immutability', probability: 0.91 },
  ]);
  assert.match(note, /src\/a\.ts/);
  assert.match(note, /\[immutability\]/);
  assert.match(note, /0\.91/);
  assert.match(note, /loaded guide/);
});

test('builds one dedup key per file and rule', () => {
  assert.equal(findingKey('a.ts', 'x'), findingKey('a.ts', 'x'));
  assert.notEqual(findingKey('a.ts', 'x'), findingKey('a.ts', 'y'));
  assert.notEqual(findingKey('a.ts', 'x'), findingKey('b.ts', 'x'));
});

test('requires visible consumers and both production and test code for new cross-file checks', () => {
  const isolated = buildFileState(
    'src/service.ts',
    'export const active = true;',
    'edit',
    [],
  );
  const local = buildRequestBody(isolated).questions;
  assert.ok(local.testability);
  assert.ok(local['unnecessary-abstraction']);
  assert.equal(local['contract-compatibility'], undefined);
  assert.equal(local['test-quality'], undefined);
  const related = buildFileState(
    'src/service.ts',
    isolated.file.body,
    'edit',
    [],
    [
      {
        path: 'src/service.test.ts',
        body: "import './service';",
        relation: 'test',
      },
      {
        path: 'src/controller.ts',
        body: "import './service';",
        relation: 'consumer',
      },
    ],
  );
  assert.ok(buildRequestBody(related).questions['test-quality']);
  assert.ok(buildRequestBody(related).questions['contract-compatibility']);
  const testOnly = buildFileState(
    'src/service.test.ts',
    'assert.ok(true)',
    'edit',
    [],
  );
  assert.equal(buildRequestBody(testOnly).questions['test-quality'], undefined);
});

test('rejects impossible probabilities and unasked workflow answers', () => {
  const answers = {
    testability: { noul: 1.5 },
    'board-completion': { noul: 0.99 },
  };
  assert.deepEqual(readFindings({ model: undefined, answers }), []);
  assert.deepEqual(
    readFindings({ model: undefined, answers }, new Set(['board-completion'])),
    [{ ruleId: 'board-completion', probability: 0.99 }],
  );
});

test('always includes the global review gate and suppresses findings when it stays below threshold', () => {
  const state = buildFileState('src/example.ts', 'const a = 1;\n', 'edit', []);
  const body = buildRequestBody(state, 'jev-custom');
  assert.equal(body.model, 'jev-custom');
  assert.ok(body.questions[GATE_RULE_ID]);
  const asked = new Set(Object.keys(body.questions));

  assert.equal(
    readGate({ model: undefined, answers: { [GATE_RULE_ID]: { noul: 0.72 } } }),
    0.72,
  );
  assert.equal(
    readGate({ model: undefined, answers: { [GATE_RULE_ID]: { noul: 1.5 } } }),
    undefined,
  );

  assert.deepEqual(
    readFindings(
      {
        model: undefined,
        answers: {
          [GATE_RULE_ID]: { noul: JEV_GATE_CUTOFF - 0.01 },
          'guard-clauses': { noul: 0.99 },
        },
      },
      asked,
    ),
    [],
  );

  assert.deepEqual(
    readFindings(
      {
        model: undefined,
        answers: { 'guard-clauses': { noul: 0.99 } },
      },
      asked,
    ),
    [],
  );

  assert.deepEqual(
    readFindings(
      {
        model: undefined,
        answers: {
          [GATE_RULE_ID]: { noul: JEV_GATE_CUTOFF },
          'fail-fast': { noul: 0.85 },
          'guard-clauses': { noul: 0.95 },
        },
      },
      asked,
    ),
    [
      { ruleId: 'guard-clauses', probability: 0.95 },
      { ruleId: 'fail-fast', probability: 0.85 },
    ],
  );
});

test('supports custom cutoff and gate thresholds in readFindings', () => {
  const asked = new Set([GATE_RULE_ID, 'guard-clauses']);
  const envelope = {
    model: undefined,
    answers: {
      [GATE_RULE_ID]: { noul: 0.5 },
      'guard-clauses': { noul: 0.7 },
    },
  };
  assert.deepEqual(readFindings(envelope, asked), []);
  assert.deepEqual(
    readFindings(envelope, asked, { cutoff: 0.7, gate: 0.5 }),
    [{ ruleId: 'guard-clauses', probability: 0.7 }],
  );
});

test('skips sensitive and hidden paths even when their extension is reviewable', () => {
  assert.equal(isSensitivePath('.env.ts'), true);
  assert.equal(isSensitivePath('src/secrets/keys.ts'), true);
  assert.equal(isSensitivePath('.hidden/app.ts'), true);
  assert.equal(isSensitivePath('src/api_key.ts'), true);
  assert.equal(isSensitivePath('src/orders/checkout.ts'), false);
  assert.equal(isReviewablePath('src/secret.ts'), false);
  assert.equal(isReviewablePath('.hidden/app.ts'), false);
});

test('formats batched advisory notes with model and framing', () => {
  const rendered = formatJevNotes([
    {
      path: 'src/a.ts',
      ruleId: 'guard-clauses',
      probability: 0.94,
      model: 'jev-1.13.0',
      dependencies: [],
    },
    {
      path: 'src/b.ts',
      ruleId: 'fail-fast',
      probability: 0.82,
      model: 'jev-1.13.0',
      dependencies: [],
    },
  ]);
  assert.match(rendered, /model jev-1\.13\.0, advisory, never a gate/);
  assert.match(rendered, /`src\/a\.ts` \[guard-clauses\] p=0\.94/);
  assert.match(rendered, /`src\/b\.ts` \[fail-fast\] p=0\.82/);
  assert.match(rendered, /classifier over the changed code/);
});
