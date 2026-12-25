import type { Plugin } from '@opencode/plugin';

export interface SessionEvent {
  readonly type: string;
  readonly sessionID: string | undefined;
  readonly data: Record<string, unknown> | undefined;
}

export type SessionEventHandler = (event: SessionEvent) => void | Promise<void>;

export interface SessionEvents {
  readonly on: (type: string, handler: SessionEventHandler) => void;
  readonly isRunning: (sessionID: string) => boolean;
  readonly dispose: () => void;
}

const SESSION_EVENT_TYPES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.idle',
  'session.compaction.ended',
  'session.compaction.failed',
  'session.forked',
  'session.revert.staged',
  'session.revert.committed',
  'session.revert.cleared',
  'session.deleted',
] as const;

const STOPPED_EXECUTION_TYPES = new Set<string>([
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.idle',
  'session.deleted',
]);

export function createSessionEvents(ctx: Plugin.Context): SessionEvents {
  const controller = new AbortController();
  const handlers = new Map<string, Set<SessionEventHandler>>();
  const running = new Set<string>();
  const stream = ctx.event.subscribe({
    types: [...SESSION_EVENT_TYPES],
    signal: controller.signal,
  });

  void (async () => {
    try {
      for await (const raw of stream) {
        const event = readSessionEvent(raw);
        if (event === undefined) {
          continue;
        }
        if (
          event.type === 'session.execution.started'
          && event.sessionID !== undefined
        ) {
          running.add(event.sessionID);
        }
        if (
          STOPPED_EXECUTION_TYPES.has(event.type)
          && event.sessionID !== undefined
        ) {
          running.delete(event.sessionID);
        }
        for (const handler of [...(handlers.get(event.type) ?? [])]) {
          await handler(event);
        }
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        throw error;
      }
    }
  })();

  return {
    on(type, handler) {
      const existing = handlers.get(type);
      if (existing === undefined) {
        handlers.set(type, new Set([handler]));
        return;
      }
      existing.add(handler);
    },
    isRunning(sessionID) {
      return running.has(sessionID);
    },
    dispose() {
      controller.abort();
      handlers.clear();
      running.clear();
    },
  };
}

function readSessionEvent(raw: unknown): SessionEvent | undefined {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    return undefined;
  }
  const data = isRecord(raw.data) ? raw.data : undefined;
  const sessionID =
    data !== undefined && typeof data.sessionID === 'string'
      ? data.sessionID
      : undefined;
  return { type: raw.type, sessionID, data };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
