import {
  GATE_RULE_ID,
  isSensitivePath,
  type JevNote,
  type JevNoulQuestion,
  type JevRequestBody,
  type JevRule,
} from './model.ts';

const MAX_PLAN_FILES = 4;
const PLAN_PATH_PATTERN =
  /(?<![\w./-])((?:[\w.-]+\/)+[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|php))\b/gu;
const EVIDENCE_RULES: ReadonlySet<string> = new Set([
  'plan-duplicates-existing',
  'plan-abstraction-justified',
  'plan-contradicts-evidence',
]);

export interface PlanEvidenceFile {
  readonly path: string;
  readonly body: string;
}

export interface AssistantReply {
  readonly agent: string | undefined;
  readonly text: string;
}

export const JEV_PLAN_GATE_QUESTION: JevRule = {
  id: GATE_RULE_ID,
  question: {
    type: 'noul',
    instructions:
      'Would a senior reviewer ask for changes to this plan before approving it, because of a design, scope or verification problem visible in `plan.text` or `files`? Judge only what is visible.',
    criteria: {
      true: 'Visible evidence shows a plan problem a reviewer would raise',
      false: 'The plan is acceptable as written, or the evidence is insufficient',
    },
  },
};

export const JEV_PLAN_RULES: readonly JevRule[] = [
  {
    id: 'plan-duplicates-existing',
    question: {
      type: 'noul',
      instructions:
        'Does `plan.text` introduce a module, type or abstraction that duplicates one already visible in `files`?',
      criteria: {
        true: 'A supplied file already provides the same responsibility and the plan adds another copy',
        false:
          'No visible duplicate exists, or the plan extends the existing one explicitly',
      },
    },
  },
  {
    id: 'plan-abstraction-justified',
    question: {
      type: 'noul',
      instructions:
        'Does the plan add an abstraction with a single caller and no clear contract that improves comprehension or testability?',
      criteria: {
        true: 'The abstraction has one caller, no stated contract and no reason in the plan',
        false:
          'The plan states a present responsibility, compatibility or testability reason, or proposes no new abstraction',
      },
    },
  },
  {
    id: 'plan-bundled-decisions',
    question: {
      type: 'noul',
      instructions:
        'Does the plan bundle independent decisions that the user or a reviewer should weigh separately?',
      criteria: {
        true: 'Two or more unrelated choices are presented as one, with no way to decide them apart',
        false: 'The decisions are separable or the plan states a single decision',
      },
    },
  },
  {
    id: 'plan-verification',
    question: {
      type: 'noul',
      instructions:
        'Does the plan change behavior without any verification step (a test, a check or a manual confirmation) stated for it?',
      criteria: {
        true: 'Changed behavior has no stated verification step',
        false: 'The plan states how the changed behavior will be verified',
      },
    },
  },
  {
    id: 'plan-contradicts-evidence',
    question: {
      type: 'noul',
      instructions:
        'Does the plan contradict a constraint visible in `files`, such as an existing API, contract or documented behavior?',
      criteria: {
        true: 'A supplied file shows a conflicting contract and the plan does not address it',
        false: 'No conflict is visible, or the plan addresses it',
      },
    },
  },
];

export interface PlanRequestBodyInput {
  readonly plan: string;
  readonly files: readonly PlanEvidenceFile[];
  readonly model: string;
}

export function buildPlanRequestBody({
  plan,
  files,
  model,
}: PlanRequestBodyInput): JevRequestBody {
  const state = {
    plan: { text: plan, mentionedFiles: filePathsIn(plan) },
    files: files.map((file) => ({ path: file.path, body: file.body })),
  };
  const questions: Record<string, JevNoulQuestion> = {
    [GATE_RULE_ID]: JEV_PLAN_GATE_QUESTION.question,
  };
  for (const rule of JEV_PLAN_RULES) {
    if (EVIDENCE_RULES.has(rule.id) && files.length === 0) {
      continue;
    }
    questions[rule.id] = rule.question;
  }
  return { model, state, questions };
}

export function filePathsIn(
  plan: string,
  maxFiles: number = MAX_PLAN_FILES,
): string[] {
  const paths = new Set<string>();
  if (maxFiles <= 0) {
    return [];
  }
  for (const match of plan.matchAll(PLAN_PATH_PATTERN)) {
    const candidate = match[1];
    if (candidate === undefined || isSensitivePath(candidate)) {
      continue;
    }
    paths.add(candidate);
    if (paths.size >= maxFiles) {
      break;
    }
  }
  return [...paths];
}

export function formatPlanNotes(notes: readonly JevNote[]): string {
  const model = notes.find((note) => note.model !== undefined)?.model;
  const header =
    model === undefined
      ? 'Sideroom Jev plan review (advisory, never a gate):'
      : `Sideroom Jev plan review (model ${model}, advisory, never a gate):`;
  const lines = notes.map(
    (note) => `- [${note.ruleId}] p=${note.probability.toFixed(2)}`,
  );
  return `${header}\n${lines.join('\n')}\n\nJev is a classifier over the plan, not a reviewer. Verify each point against the code the plan touches and the loaded guide; change the plan only if the evidence confirms it.`;
}

export function latestAssistantReply(
  messages: readonly unknown[],
): AssistantReply | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      !isRecord(message)
      || message.type !== 'assistant'
      || !Array.isArray(message.content)
    ) {
      continue;
    }
    const parts: string[] = [];
    for (const part of message.content) {
      if (
        isRecord(part)
        && part.type === 'text'
        && typeof part.text === 'string'
      ) {
        parts.push(part.text);
      }
    }
    const text = parts.join('\n').trim();
    if (text.length === 0) {
      continue;
    }
    return {
      agent: typeof message.agent === 'string' ? message.agent : undefined,
      text,
    };
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
