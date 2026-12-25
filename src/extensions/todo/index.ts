import type { Plugin } from '@opencode/plugin';
import { isFileMutationTool } from '../../shared/opencode-tools.ts';
import { completedToolCalls } from '../../shared/session-history.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { registerTurnStart } from '../../shared/turn-lifecycle.ts';
import { TOOL_TEXT_VOICE_NOTE } from '../../shared/voice-text.ts';
import {
  applyTodoParams,
  formatBoardBlock,
  parseTodoParams,
  prepareTodoArguments,
  TODO_ACTION,
  TODO_STATUS,
  type TodoAction,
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
  readonly isInteractive: (sessionID: string) => boolean | Promise<boolean>;
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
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

  const reconstructItems = async (sessionID: string): Promise<void> => {
    const messages = await ctx.session.context({
      sessionID: sessionID as never,
    });
    const state = sessions.get(sessionID);
    state.remindedThisTurn = false;
    state.lastSentBlock = undefined;
    await commit(sessionID, itemsFromHistory(messages));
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
          throw new Error(parsed.message);
        }
        if (parsed.params.action === TODO_ACTION.propose) {
          const interactiveResult = options.isInteractive(toolCtx.sessionID);
          const interactive =
            typeof interactiveResult === 'boolean'
              ? interactiveResult
              : await interactiveResult;
          if (!interactive) {
            throw new Error(UI_UNAVAILABLE);
          }
        }

        const state = await ensureLoaded(toolCtx.sessionID);
        const applied = applyTodoParams(state.items, parsed.params);
        if (!applied.ok) {
          throw new Error(applied.message);
        }

        await commit(toolCtx.sessionID, applied.items);
        return {
          content: successMessage(parsed.params.action, applied.items),
          metadata: { action: parsed.params.action, items: applied.items },
        };
      },
    });
  });

  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(event.system, TODO_PROMPT_HEADING, TODO_PROMPT);
  });

  await registerTurnStart(ctx, options, (sessionID) => {
    const state = sessions.get(sessionID);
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

  const reconstructEvent = async (event: {
    readonly sessionID: string | undefined;
  }): Promise<void> => {
    if (event.sessionID === undefined) {
      return;
    }
    await reconstructItems(event.sessionID);
  };

  options.sessionEvents?.on('session.compaction.ended', (event) => {
    if (event.sessionID === undefined) {
      return;
    }
    sessions.get(event.sessionID).lastSentBlock = undefined;
  });
  options.sessionEvents?.on('session.forked', reconstructEvent);
  options.sessionEvents?.on('session.revert.staged', reconstructEvent);
  options.sessionEvents?.on('session.revert.committed', reconstructEvent);
  options.sessionEvents?.on('session.revert.cleared', reconstructEvent);
  options.sessionEvents?.on('session.deleted', async (event) => {
    if (event.sessionID === undefined) {
      return;
    }
    sessions.delete(event.sessionID);
    await ctx.storage.remove(`${STORAGE_PREFIX}${event.sessionID}`);
  });

  await ctx.tool.hook('execute.after', async (event) => {
    if (event.status !== 'completed' || !isFileMutationTool(event.tool)) {
      return;
    }
    const state = await ensureLoaded(event.sessionID);
    if (state.remindedThisTurn) {
      return;
    }
    if (state.items.length === 0) {
      const interactiveResult = options.isInteractive(event.sessionID);
      const interactive =
        typeof interactiveResult === 'boolean'
          ? interactiveResult
          : await interactiveResult;
      if (!interactive) {
        return;
      }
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

function itemsFromHistory(messages: readonly unknown[]): readonly TodoItem[] {
  let items: readonly TodoItem[] = [];
  for (const call of completedToolCalls(messages)) {
    if (call.name !== TOOL_NAME) {
      continue;
    }
    const metadataItems = call.metadata?.items;
    if (Array.isArray(metadataItems)) {
      const parsedItems = readStoredItems(metadataItems);
      if (parsedItems !== undefined) {
        items = parsedItems;
        continue;
      }
    }
    const parsed = parseTodoParams(prepareTodoArguments(call.input));
    if (!parsed.ok) {
      continue;
    }
    const applied = applyTodoParams(items, parsed.params);
    if (applied.ok) {
      items = applied.items;
    }
  }
  return items;
}

function successMessage(action: TodoAction, items: readonly TodoItem[]): string {
  if (action === TODO_ACTION.propose) {
    if (items.length === 0) {
      return 'Board cleared: no items left.';
    }
    return `Board proposed: ${itemCountLabel(items.length)}.`;
  }
  return `Board updated: ${itemCountLabel(items.length)}.`;
}

function itemCountLabel(count: number): string {
  return `${String(count)} item${count === 1 ? '' : 's'}`;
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
      typeof record.id !== 'string'
      || typeof record.content !== 'string'
      || typeof record.status !== 'string'
      || !validStatuses.has(record.status)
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
