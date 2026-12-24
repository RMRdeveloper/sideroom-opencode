import { randomUUID } from 'node:crypto';
import type { Plugin } from '@opencode/plugin';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { TOOL_TEXT_VOICE_NOTE } from '../../shared/voice-text.ts';
import {
  type AskAnswer,
  type AskQuestion,
  type AskResult,
  formatAnswerLines,
  MULTIPLE_SELECTION_MODE,
  normalizeNote,
  parseAskParams,
  prepareAskArguments,
  SINGLE_SELECTION_MODE,
  TOOL_NAME,
  UI_UNAVAILABLE,
} from './model.ts';

export const ASK_PROMPT_HEADING = 'Sideroom clarifying questions (sideroom_ask):';
export const ASK_PROMPT = `${ASK_PROMPT_HEADING}
- Follow the sideroom-grill skill before non-trivial work without a settled spec. One sideroom_ask call is one batch; call again for another round.
- Read the repository first: reuse a consistent project fact. An architectural decision (boundaries, dependencies, cost, security, operations, persistence, public contracts, future change difficulty) is never settled silently: never assume it. Follow the sideroom-architecture skill; ask through sideroom_ask with practical consequences and a one-line justification for one recommendation. Name inconsistent patterns in the prompt. Take minor decisions yourself.
- Recommend evidence-backed long-term quality: maintainability and growth for known needs over initial speed. State the upfront cost; avoid speculative capacity. If decisive facts or figures are missing, ask for them first through sideroom_ask; recommend gathering evidence, not an unsupported solution.
- Write sideroom_ask prompts, tab labels, option labels, and option descriptions in the language the user is speaking; keep ids and option values in English.
- ${TOOL_TEXT_VOICE_NOTE} This covers every sideroom_ask prompt, tab label, option label and option description.
- sideroom_ask always adds Out of scope and a write-your-own answer; never send them yourself. A single-selection question needs recommendationIndex; a multiple-selection question needs recommendedIndices and never recommendationIndex. The submit step also takes a free note from the user; read it as part of the answer, even when it narrows a chosen option.
- sideroom_ask only works in the interactive TUI; it errors in headless runs.`;

const ASK_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string', maxLength: 16 },
          prompt: { type: 'string' },
          options: {
            type: 'array',
            minItems: 2,
            maxItems: 4,
            items: {
              type: 'object',
              properties: {
                value: { type: 'string' },
                label: { type: 'string', maxLength: 60 },
                description: { type: 'string' },
              },
              required: ['value', 'label'],
            },
          },
          selectionMode: {
            type: 'string',
            enum: [SINGLE_SELECTION_MODE, MULTIPLE_SELECTION_MODE],
          },
          recommendationIndex: { type: 'integer', minimum: 0 },
          recommendedIndices: {
            type: 'array',
            minItems: 1,
            items: { type: 'integer', minimum: 0 },
          },
        },
        required: ['id', 'prompt', 'options'],
      },
    },
  },
  required: ['questions'],
} as const;

export interface PendingAskRequest {
  readonly requestId: string;
  readonly sessionID: string;
  readonly questions: readonly AskQuestion[];
}

export interface AskSubmission {
  readonly requestId: string;
  readonly answers?: readonly AskAnswer[];
  readonly note?: string;
  readonly cancelled: boolean;
}

export interface AskController {
  readonly getPending: (sessionID: string) => PendingAskRequest | undefined;
  readonly submit: (submission: AskSubmission) => boolean;
}

export interface RegisterAskOptions {
  readonly isInteractive: (sessionID: string) => boolean | Promise<boolean>;
  readonly onAskRequested: (request: PendingAskRequest) => void;
  readonly onAskResolved: (payload: {
    readonly requestId: string;
    readonly sessionID: string;
  }) => void;
  readonly onAskCompleted?: (payload: {
    readonly sessionID: string;
    readonly questions: readonly AskQuestion[];
    readonly result: AskResult;
  }) => void;
}

interface ActiveAskEntry {
  readonly request: PendingAskRequest;
  readonly resolve: (submission: AskSubmission) => void;
}

export async function registerAsk(
  ctx: Plugin.Context,
  options: RegisterAskOptions,
): Promise<AskController> {
  const activeByRequest = new Map<string, ActiveAskEntry>();
  const activeBySession = new Map<string, string>();

  const settleRequest = (submission: AskSubmission): boolean => {
    const entry = activeByRequest.get(submission.requestId);
    if (entry === undefined) {
      return false;
    }
    activeByRequest.delete(submission.requestId);
    if (activeBySession.get(entry.request.sessionID) === submission.requestId) {
      activeBySession.delete(entry.request.sessionID);
    }
    entry.resolve(submission);
    options.onAskResolved({
      requestId: entry.request.requestId,
      sessionID: entry.request.sessionID,
    });
    return true;
  };

  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(event.system, ASK_PROMPT_HEADING, ASK_PROMPT);
  });

  await ctx.tool.transform((editor) => {
    editor.add({
      name: TOOL_NAME,
      description:
        'Ask the user one or more questions in the language they are speaking. Use for clarifying requirements, getting preferences, or confirming decisions. Each question must include a recommended option, or several recommended options when it accepts multiple selections. For a single question, shows a simple option list. For multiple questions, shows a tab-based interface. Every batch ends on a submit step where the user reviews the answers and may add a note.',
      input: ASK_INPUT_SCHEMA,
      async execute(rawInput, toolCtx) {
        const prepared = prepareAskArguments(rawInput);
        const parsed = parseAskParams(prepared);
        if (!parsed.ok) {
          throw new Error(parsed.message);
        }
        const interactiveResult = options.isInteractive(toolCtx.sessionID);
        const interactive =
          typeof interactiveResult === 'boolean'
            ? interactiveResult
            : await interactiveResult;
        if (!interactive) {
          throw new Error(UI_UNAVAILABLE);
        }
        const previousRequestId = activeBySession.get(toolCtx.sessionID);
        if (previousRequestId !== undefined) {
          settleRequest({ requestId: previousRequestId, cancelled: true });
        }

        const requestId = randomUUID();
        const request: PendingAskRequest = {
          requestId,
          sessionID: toolCtx.sessionID,
          questions: parsed.questions,
        };

        const submission = await new Promise<AskSubmission>((resolve) => {
          const onAbort = () => {
            settleRequest({ requestId, cancelled: true });
          };
          if (toolCtx.signal.aborted) {
            resolve({ requestId, cancelled: true });
            return;
          }
          toolCtx.signal.addEventListener('abort', onAbort, { once: true });
          activeByRequest.set(requestId, {
            request,
            resolve: (result) => {
              toolCtx.signal.removeEventListener('abort', onAbort);
              resolve(result);
            },
          });
          activeBySession.set(toolCtx.sessionID, requestId);
          options.onAskRequested(request);
        });

        const note =
          submission.note === undefined
            ? undefined
            : normalizeNote(submission.note);
        const answers = submission.answers ?? [];
        const details: AskResult = {
          questions: parsed.questions,
          answers,
          ...(note !== undefined ? { note } : {}),
          cancelled: submission.cancelled,
        };

        if (details.cancelled) {
          throw new Error('User cancelled the questionnaire');
        }

        options.onAskCompleted?.({
          sessionID: toolCtx.sessionID,
          questions: parsed.questions,
          result: details,
        });

        return {
          content: formatAnswerLines({
            questions: parsed.questions,
            answers,
            note,
          }).join('\n'),
          metadata: details,
        };
      },
    });
  });

  return {
    getPending(sessionID) {
      const requestId = activeBySession.get(sessionID);
      if (requestId === undefined) {
        return undefined;
      }
      return activeByRequest.get(requestId)?.request;
    },
    submit(submission) {
      return settleRequest(submission);
    },
  };
}
