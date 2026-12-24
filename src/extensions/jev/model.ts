import { LANGUAGE, languageForPath } from '../../shared/language.ts';
import {
  type AddedLine,
  addedLinesWithPositions,
} from '../../shared/added-lines.ts';
import {
  DEFAULT_JEV_CUTOFF,
  DEFAULT_JEV_ENDPOINT,
  DEFAULT_JEV_GATE,
  DEFAULT_JEV_MODEL,
} from '../../shared/config.ts';

export const JEV_ENDPOINT = DEFAULT_JEV_ENDPOINT;
export const JEV_MODEL = DEFAULT_JEV_MODEL;
export const VIOLATION_PROBABILITY = DEFAULT_JEV_CUTOFF;
export const JEV_GATE_CUTOFF = DEFAULT_JEV_GATE;
export const GATE_RULE_ID = 'would-reject';

export const MAX_STATE_BYTES = 32_000;
export const MAX_REQUEST_BYTES = 64_000;

const NOUL_TYPE = 'noul';

export const SENSITIVE_NAME =
  /secret|credential|password|token|private.?key|api.?key|auth.?key|(?:^|[._-])(?:env|private|key)(?:[._-]|$)/iu;

export interface JevNoulQuestion {
  readonly type: typeof NOUL_TYPE;
  readonly instructions: string;
  readonly criteria: { readonly true: string; readonly false: string };
}

export interface JevRule {
  readonly id: string;
  readonly question: JevNoulQuestion;
}

export const JEV_GATE_QUESTION: JevRule = {
  id: GATE_RULE_ID,
  question: {
    type: NOUL_TYPE,
    instructions:
      'Would a senior reviewer reject this change in code review because of a design, correctness or maintainability problem that is visible in `file.body`, `change.addedLines` or `context.files`? Judge only what is visible; do not speculate about unseen code or requirements.',
    criteria: {
      true: 'Visible evidence shows a problem a reviewer would raise',
      false:
        'The change is acceptable, or the evidence is insufficient to claim a problem',
    },
  },
};

export const JEV_QUESTIONNAIRE_GATE_QUESTION: JevRule = {
  id: GATE_RULE_ID,
  question: {
    type: NOUL_TYPE,
    instructions:
      'Would a senior reviewer ask to reword these questions before showing them to the user, because of an option design or a recommendation problem visible in `questions`? Judge only what is visible.',
    criteria: {
      true: 'Visible evidence shows a question problem a reviewer would raise',
      false: 'The questions are acceptable, or the evidence is insufficient',
    },
  },
};

export const JEV_TODO_GATE_QUESTION: JevRule = {
  id: GATE_RULE_ID,
  question: {
    type: NOUL_TYPE,
    instructions:
      'Would a senior reviewer reject a completion claim in `items` because the visible evidence or observed check state contradicts it? Judge only what is visible.',
    criteria: {
      true: 'A completed item claims work contradicted by visible evidence or failed checks',
      false: 'No contradiction is visible, or the evidence is insufficient',
    },
  },
};

export const JEV_RULES: readonly JevRule[] = [
  {
    id: 'guard-clauses',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, is the control flow nested so the main path is buried, instead of validating and exiting early?',
      criteria: {
        true: 'Conditionals nest two or more levels deep, or the main path sits inside a condition that could have returned early',
        false:
          'Each condition is handled with an early return or a flat sequence',
      },
    },
  },
  {
    id: 'fail-fast',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, is an invalid or impossible state papered over with a silent fallback instead of failing immediately?',
      criteria: {
        true: 'A default value or a silent coercion hides a broken dependency or a state that should never happen',
        false:
          'An impossible or invalid case throws with a clear message, or no such case appears',
      },
    },
  },
  {
    id: 'command-query',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, does a function return a value while changing a parameter, shared state or an external resource, or does a getter/query cause such a side effect? Ignore changes to local collections created inside the function to build its result.',
      criteria: {
        true: 'A function returns data while changing caller-visible state, or a getter/query mutates that state',
        false:
          'Local accumulation and read-only file access do not change caller-visible state',
      },
    },
  },
  {
    id: 'null-handling',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, is the same empty value reused to mean several different states, or are `null` and `undefined` mixed for one meaning?',
      criteria: {
        true: 'One empty value carries more than one business meaning, or null and undefined stand for the same thing in different places',
        false:
          'One convention is used and each distinct state has its own value',
      },
    },
  },
  {
    id: 'immutability',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, is an object or array received as a parameter modified in place?',
      criteria: {
        true: 'A parameter is pushed, assigned or deleted into, or a transform writes to state outside itself',
        false: 'New values are returned instead of changing the inputs',
      },
    },
  },
  {
    id: 'validate-once',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Does `change.addedLines` repeat a required, type or range check that is visibly performed at the input boundary in `file.body` or `context.files`? Do not infer unseen validation.',
      criteria: {
        true: 'The same check is visible both at the boundary and in the added lines',
        false:
          'The boundary check is not visible, or the added lines do not repeat it',
      },
    },
  },
  {
    id: 'single-responsibility',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Do the added lines give the changed function or class two unrelated reasons to change, visible in its body? Do not flag a function merely for coordinating focused collaborators.',
      criteria: {
        true: 'The changed unit itself performs two unrelated responsibilities with visible evidence',
        false:
          'The unit has one responsibility or only coordinates separate focused units',
      },
    },
  },
  {
    id: 'dependency-direction',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Do the added lines introduce an import from business/domain code to infrastructure, HTTP, or a framework? Use paths and bodies in `context.files` as evidence; never infer a layer from an unavailable file.',
      criteria: {
        true: 'A new inward-to-outward dependency is visible in the import and its related file',
        false:
          'No such dependency is visible, or the roles of the files are unclear',
      },
    },
  },
  {
    id: 'comments',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Does a comment in `change.addedLines` merely narrate obvious code instead of explaining non-obvious intent, a trade-off or a hazard?',
      criteria: {
        true: 'A newly added comment repeats what the adjacent code already says',
        false: 'No comment was added, or it explains non-obvious intent',
      },
    },
  },
  {
    id: 'testability',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Do the added lines hardcode clock, network or randomness inside business logic, making deterministic tests difficult? Do not flag infrastructure adapters or entry points merely for using their own APIs.',
      criteria: {
        true: 'Business behavior directly depends on an uncontrollable external dependency with no visible injection point',
        false:
          'Dependencies are supplied, or the code is the adapter/composition boundary itself',
      },
    },
  },
  {
    id: 'contract-compatibility',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Do added lines change a function signature, return shape or behavior in a way that demonstrably conflicts with a supplied non-test consumer? Require a concrete mismatch in visible code; do not speculate about unseen callers.',
      criteria: {
        true: 'A supplied consumer calls or interprets the changed contract incompatibly',
        false:
          'Visible consumers remain compatible, or there is insufficient evidence',
      },
    },
  },
  {
    id: 'test-quality',
    question: {
      type: NOUL_TYPE,
      instructions:
        'For behavior touched by the added lines, do supplied related tests have a demonstrable blind spot: assertions that cannot detect that behavior failing, or an explicit changed error branch left untested? Use both production and test bodies. Never infer absent repository coverage from missing files or partial context. Do not request tests that mirror implementation or cover unrelated code.',
      criteria: {
        true: 'Visible relevant tests fail to assert the changed observable behavior or a visible changed error case, with concrete evidence',
        false:
          'Assertions cover the behavior, the change is low-impact, or evidence is incomplete',
      },
    },
  },
  {
    id: 'decomposition-by-intent',
    question: {
      type: NOUL_TYPE,
      instructions:
        'In `change.addedLines`, does the changed function obscure orchestration with a coherent implementation operation that a named function with a clear contract would make understandable without reading its implementation, or does a new split make tightly coupled steps harder to understand? Require the operation and its surrounding orchestration or helper caller to be visible in `file.body` or `context.files`; do not infer unseen bodies. One caller is sufficient for a useful extraction. Never flag function length alone or require a split that introduces shared mutable state, excessive parameters, or functions that must be read together.',
      criteria: {
        true: 'Visible bodies show added implementation details obscuring the caller flow, with a coherent extractable operation and a clear independent contract, or a new split demonstrably harms comprehension by separating tightly coupled steps',
        false:
          'Names and contracts already convey the flow, coupled steps belong together, length is the only signal, or evidence is insufficient',
      },
    },
  },
  {
    id: 'unnecessary-abstraction',
    question: {
      type: NOUL_TYPE,
      instructions:
        'Do the added lines introduce a demonstrably redundant layer or combine visibly different domain concepts solely for similar syntax? Require evidence in supplied bodies. A single caller, delegation, injection, compatibility or a clear responsibility is not by itself a violation. Never infer requirements are absent or recommend removing required behavior.',
      criteria: {
        true: 'The added abstraction duplicates an existing role without adding a contract, responsibility or testability, or mixes visibly distinct concepts',
        false:
          'It serves a present responsibility or contract, or evidence is insufficient',
      },
    },
  },
];

export function isSensitivePath(path: string): boolean {
  for (const segment of path.split(/[/\\]/u)) {
    if (segment === '' || segment === '.' || segment === '..') {
      continue;
    }
    if (segment.startsWith('.') || SENSITIVE_NAME.test(segment)) {
      return true;
    }
  }
  return false;
}

export function isTestPath(path: string): boolean {
  return /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:[._-](?:test|spec)|_test)\.[^/]+$|(?:^|\/)test_[^/]+$|Test\.java$/u.test(
    path,
  );
}

export interface JevRelatedFile {
  readonly path: string;
  readonly body: string;
  readonly relation: 'imported' | 'consumer' | 'test';
}

export interface JevFileState {
  readonly file: {
    readonly path: string;
    readonly language: string;
    readonly body: string;
  };
  readonly change: {
    readonly kind: string;
    readonly addedLines: readonly string[];
  };
  readonly context: {
    readonly files: readonly JevRelatedFile[];
    readonly partial: boolean;
  };
}

export interface JevRequestBody {
  readonly model: string;
  readonly state: unknown;
  readonly questions: Readonly<Record<string, JevNoulQuestion>>;
}

export interface JevNoulAnswer {
  readonly noul: number;
}

export interface JevResponseEnvelope {
  readonly model: string | undefined;
  readonly answers: Readonly<Record<string, JevNoulAnswer>> | undefined;
}

export interface JevFinding {
  readonly ruleId: string;
  readonly probability: number;
}

export interface JevNote {
  readonly path: string;
  readonly ruleId: string;
  readonly probability: number;
  readonly model: string | undefined;
  readonly dependencies: readonly string[];
}

export interface ReadFindingsOptions {
  readonly cutoff?: number;
  readonly gate?: number;
}

export function buildFileState(
  path: string,
  body: string,
  kind: string,
  lines: readonly AddedLine[],
  relatedFiles: readonly JevRelatedFile[] = [],
  partial = false,
): JevFileState {
  return {
    file: { path, language: languageForPath(path), body },
    change: { kind, addedLines: lines.map((line) => line.text) },
    context: { files: relatedFiles, partial },
  };
}

export function addedLinesForWrite(
  previous: string | undefined,
  next: string,
): AddedLine[] {
  return addedLinesWithPositions(previous, next);
}

export function addedLinesForEdit(
  edits: readonly { readonly oldText: string; readonly newText: string }[],
): AddedLine[] {
  return edits.flatMap((edit) =>
    addedLinesWithPositions(edit.oldText, edit.newText),
  );
}

export function isReviewablePath(path: string): boolean {
  return languageForPath(path) !== LANGUAGE.generic && !isSensitivePath(path);
}

export function stateFitsBudget(
  state: JevFileState,
  model: string = JEV_MODEL,
): boolean {
  return requestFitsBudget(buildRequestBody(state, model));
}

export function requestFitsBudget(request: JevRequestBody): boolean {
  const longestQuestion = Object.values(request.questions).reduce(
    (longest, question) =>
      Math.max(longest, Buffer.byteLength(JSON.stringify(question))),
    0,
  );
  return (
    Buffer.byteLength(JSON.stringify(request.state)) + longestQuestion <=
      MAX_STATE_BYTES &&
    Buffer.byteLength(JSON.stringify(request)) <= MAX_REQUEST_BYTES
  );
}

export function buildRequestBody(
  file: JevFileState,
  model: string = JEV_MODEL,
): JevRequestBody {
  const questions: Record<string, JevNoulQuestion> = {
    [GATE_RULE_ID]: JEV_GATE_QUESTION.question,
  };
  const hasImportedFile = file.context.files.some(
    (related) => related.relation === 'imported',
  );
  const hasConsumer = file.context.files.some(
    (related) => related.relation === 'consumer' && !isTestPath(related.path),
  );
  const hasTest =
    isTestPath(file.file.path) ||
    file.context.files.some((related) => isTestPath(related.path));
  const hasProduction =
    !isTestPath(file.file.path) ||
    file.context.files.some((related) => !isTestPath(related.path));
  const addedText = file.change.addedLines.join('\n');
  for (const rule of JEV_RULES) {
    if (rule.id === 'dependency-direction' && !hasImportedFile) {
      continue;
    }
    if (rule.id === 'comments' && !/(?:\/\/|\/\*|#)/u.test(addedText)) {
      continue;
    }
    if (rule.id === 'contract-compatibility' && !hasConsumer) {
      continue;
    }
    if (rule.id === 'test-quality' && (!hasTest || !hasProduction)) {
      continue;
    }
    questions[rule.id] = rule.question;
  }
  return { model, state: file, questions };
}

export function parseEnvelope(text: string): JevResponseEnvelope | undefined {
  const payload = parseJsonObject(text);
  if (payload === undefined) {
    return undefined;
  }
  const model = typeof payload.model === 'string' ? payload.model : undefined;
  return { model, answers: readAnswers(payload.answers) };
}

export function readGate(envelope: JevResponseEnvelope): number | undefined {
  const gate = envelope.answers?.[GATE_RULE_ID];
  if (gate === undefined || !isProbability(gate.noul)) {
    return undefined;
  }
  return gate.noul;
}

export function readFindings(
  envelope: JevResponseEnvelope,
  askedRuleIds: ReadonlySet<string> = new Set(JEV_RULES.map((rule) => rule.id)),
  options: ReadFindingsOptions = {},
): readonly JevFinding[] {
  const answers = envelope.answers;
  if (answers === undefined) {
    return [];
  }
  const cutoff = options.cutoff ?? VIOLATION_PROBABILITY;
  const gate = options.gate ?? JEV_GATE_CUTOFF;
  if (askedRuleIds.has(GATE_RULE_ID)) {
    const gateProbability = readGate(envelope);
    if (gateProbability === undefined || gateProbability < gate) {
      return [];
    }
  }
  const findings: JevFinding[] = [];
  for (const ruleId of askedRuleIds) {
    if (ruleId === GATE_RULE_ID) {
      continue;
    }
    const answer = answers[ruleId];
    if (answer === undefined || !isProbability(answer.noul)) {
      continue;
    }
    if (answer.noul < cutoff) {
      continue;
    }
    findings.push({ ruleId, probability: answer.noul });
  }
  return findings.sort(
    (left, right) =>
      right.probability - left.probability ||
      compareText(left.ruleId, right.ruleId),
  );
}

export function findingKey(path: string, ruleId: string): string {
  return `${path}#${ruleId}`;
}

export function formatFindings(
  path: string,
  findings: readonly JevFinding[],
  model?: string,
): string {
  const header =
    model === undefined
      ? `Sideroom Jev review flagged ${path} (advisory, never a gate):`
      : `Sideroom Jev review flagged ${path} (model ${model}, advisory, never a gate):`;
  return [
    header,
    ...findings.map(
      (finding) =>
        `- [${finding.ruleId}] Jev sees a likely problem here (confidence ${finding.probability.toFixed(2)}). Check it against the evidence and the contract in the loaded guide, and change the code only if it really breaks the rule. Missing context is not proof of a problem.`,
    ),
  ].join('\n');
}

export function formatJevNotes(notes: readonly JevNote[]): string {
  const model = notes.find((note) => note.model !== undefined)?.model;
  const header =
    model === undefined
      ? 'Sideroom Jev review (advisory, never a gate):'
      : `Sideroom Jev review (model ${model}, advisory, never a gate):`;
  const lines = notes.map(
    (note) =>
      `- \`${note.path}\` [${note.ruleId}] p=${note.probability.toFixed(2)}`,
  );
  return `${header}\n${lines.join('\n')}\n\nJev is a classifier over the changed code, not a reviewer. Verify each point against the loaded guide and the changed file; change the code only if the evidence confirms it. Missing context is not proof of a problem.`;
}

function isProbability(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return parsed as Record<string, unknown>;
}

function readAnswers(
  value: unknown,
): Record<string, JevNoulAnswer> | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const answers: Record<string, JevNoulAnswer> = {};
  for (const [id, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const { noul } = entry as { noul?: unknown };
    if (typeof noul === 'number') {
      answers[id] = { noul };
    }
  }
  return answers;
}
