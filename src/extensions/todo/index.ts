import type { Plugin } from '@opencode/plugin';
import { isFileMutationTool } from '../../shared/opencode-tools.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { TOOL_TEXT_VOICE_NOTE } from '../../shared/voice-text.ts';
import {
  applyTodoParams,
  formatBoardBlock,
  parseTodoParams,
  prepareTodoArguments,
  TODO_ACTION,
  TODO_STATUS,
  type TodoItem,
  TOOL_NAME,
  UI_UNAVAILABLE,
} from './model.ts';

const STORAGE_PREFIX = 'sideroom:todo:';

export const TODO_PROMPT_HEADING = 'Sideroom work board (sideroom_todo):';
export const TODO_PROMPT = `${TODO_PROMPT_HEADING}
- Use sideroom_todo to maintain a live work board when implementation has more than one step.
- ${TOOL_TEXT_VOICE_NOTE} Each sideroom_todo item says what will be done and which result it serves, in the user's language.
- While any item is pending, exactly one must be in_progress.
- Update at task milestones, not after each tool call. Complete the current item and start the next item in the same update call.
- propose is interactive-TUI-only; update also works in headless runs.`;

const TODO_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: [TODO_ACTION.propose, TODO_ACTION.update],
      description: 'propose replaces the full board; update patches items by id.',
    },
    items: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          content: { type: 'string' },
          status: {
            type: 'string',
            enum: [
              TODO_STATUS.pending,
              TODO_STATUS.inProgress,
              TODO_STATUS.completed,
              TODO_STATUS.cancelled,
            ],
          },
        },
        required: ['id', 'content', 'status'],
      },
    },
    patches: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: [
              TODO_STATUS.pending,
              TODO_STATUS.inProgress,
              TODO_STATUS.completed,
              TODO_STATUS.cancelled,
            ],
          },
          content: { type: 'string' },
        },
        required: ['id'],
      },
    },
  },
  required: ['action'],
} as const;

interface TodoSessionState {
  items: readonly TodoItem[];
  lastSentBlock: string | undefined;
  remindedThisTurn: boolean;
  loaded: boolean;
}

export interface TodoController {
  readonly getItems: (sessionID: string) => readonly TodoItem[];
  readonly loadItems: (sessionID: string) => Promise<readonly TodoItem[]>;
}

export interface RegisterTodoOptions {
  readonly isInteractive: () => boolean;
  readonly onBoardUpdated: (payload: {
    readonly sessionID: string;
    readonly items: readonly TodoItem[];
  }) => void;
}

export async function registerTodo(
  ctx: Plugin.Context,
  options: RegisterTodoOptions,
): Promise<TodoController> {
  const sessions = createSessionRegistry<TodoSessionState>(
    () => ({
      items: [],
      lastSentBlock: undefined,
      remindedThisTurn: false,
      loaded: false,
    }),
    (source) => ({
      items: source.items.map((item) => ({ ...item })),
      lastSentBlock: undefined,
      remindedThisTurn: false,
      loaded: true,
    }),
  );

  const ensureLoaded = async (sessionID: string): Promise<TodoSessionState> => {
    const state = sessions.get(sessionID);
    if (state.loaded) {
      return state;
    }
    state.loaded = true;
    const stored = await ctx.storage.get(`${STORAGE_PREFIX}${sessionID}`);
    if (Array.isArray(stored)) {
      const parsed = readStoredItems(stored);
      if (parsed !== undefined) {
        state.items = parsed;
      }
    }
    return state;
  };

  const commit = async (
    sessionID: string,
    items: readonly TodoItem[],
  ): Promise<void> => {
    const state = sessions.get(sessionID);
    state.items = items;
    state.loaded = true;
    await ctx.storage.set(
      `${STORAGE_PREFIX}${sessionID}`,
      items.map((item) => ({ ...item })),
    );
    options.onBoardUpdated({ sessionID, items });
  };

  await ctx.tool.transform((editor) => {
    editor.add({
      name: TOOL_NAME,
      description:
        'Maintain a live, user-visible work board. propose replaces the full board; update patches existing items by id.',
      input: TODO_INPUT_SCHEMA,
      async execute(rawInput, toolCtx) {
        const prepared = prepareTodoArguments(rawInput);
        const parsed = parseTodoParams(prepared);
        if (!parsed.ok) {
          return {
            content: parsed.message,
            metadata: { error: parsed.message },
          };
        }
        if (
          parsed.params.action === TODO_ACTION.propose &&
          !options.isInteractive()
        ) {
          return {
            content: UI_UNAVAILABLE,
            metadata: { error: UI_UNAVAILABLE },
          };
        }

        const state = await ensureLoaded(toolCtx.sessionID);
        const applied = applyTodoParams(state.items, parsed.params);
        if (!applied.ok) {
          return {
            content: applied.message,
            metadata: { error: applied.message },
          };
        }

        await commit(toolCtx.sessionID, applied.items);
        const completedCount = applied.items.filter(
          (item) => item.status === TODO_STATUS.completed,
        ).length;
        const summary = `Board updated (${String(completedCount)}/${String(applied.items.length)} completed).`;
        return {
          content: summary,
          metadata: { items: applied.items },
        };
      },
    });
  });

  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(event.system, TODO_PROMPT_HEADING, TODO_PROMPT);
  });

  await ctx.session.hook('prompt', (event) => {
    const state = sessions.get(event.sessionID);
    state.remindedThisTurn = false;
  });

  await ctx.session.hook('experimental.step', async (event) => {
    const state = await ensureLoaded(event.sessionID);
    if (state.items.length === 0) {
      state.lastSentBlock = undefined;
      return;
    }
    const block = formatBoardBlock(state.items);
    if (state.lastSentBlock === block) {
      return;
    }
    state.lastSentBlock = block;
    event.messages.push({ text: block });
  });

  await ctx.session.hook('compaction', (event) => {
    const state = sessions.get(event.sessionID);
    state.lastSentBlock = undefined;
  });

  await ctx.tool.hook('execute.after', async (event) => {
    if (event.status !== 'completed' || !isFileMutationTool(event.tool)) {
      return;
    }
    const state = await ensureLoaded(event.sessionID);
    if (state.remindedThisTurn) {
      return;
    }
    if (state.items.length === 0 && !options.isInteractive()) {
      return;
    }
    if (
      state.items.length > 0 &&
      !state.items.some(
        (item) =>
          item.status === TODO_STATUS.pending ||
          item.status === TODO_STATUS.inProgress,
      )
    ) {
      return;
    }
    state.remindedThisTurn = true;
    const text =
      state.items.length === 0
        ? 'If this work has more than one step, use sideroom_todo propose to show the plan, then update it at each task milestone, not after every tool call.'
        : 'Update sideroom_todo when a task changes status: mark the finished one and start the next in the same call. A tool that ran is not a status change.';
    await ctx.session.synthetic({
      sessionID: event.sessionID,
      text,
      delivery: 'steer',
      resume: false,
    });
  });

  return {
    getItems(sessionID) {
      return sessions.get(sessionID).items;
    },
    async loadItems(sessionID) {
      const state = await ensureLoaded(sessionID);
      return state.items;
    },
  };
}

function readStoredItems(raw: unknown[]): readonly TodoItem[] | undefined {
  const validStatuses = new Set<string>(Object.values(TODO_STATUS));
  const items: TodoItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      return undefined;
    }
    const record = entry as Record<string, unknown>;
    if (
      typeof record.id !== 'string' ||
      typeof record.content !== 'string' ||
      typeof record.status !== 'string' ||
      !validStatuses.has(record.status)
    ) {
      return undefined;
    }
    items.push({
      id: record.id,
      content: record.content,
      status: record.status as TodoItem['status'],
    });
  }
  return items;
}
