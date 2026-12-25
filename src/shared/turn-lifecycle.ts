import type { Plugin } from '@opencode/plugin';
import type { SessionEvent, SessionEvents } from './session-events.ts';

export interface TurnStartOptions {
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
}

export async function registerTurnStart(
  ctx: Plugin.Context,
  options: TurnStartOptions,
  onNewTurn: (sessionID: string) => void | Promise<void>,
): Promise<void> {
  const resetBeforeFirstStep = new Set<string>();

  await ctx.session.hook('prompt', async (event) => {
    if (options.isSessionRunning?.(event.sessionID) === true) {
      return;
    }
    resetBeforeFirstStep.add(event.sessionID);
    await onNewTurn(event.sessionID);
  });

  await ctx.session.hook('experimental.step', async (event) => {
    const alreadyReset = resetBeforeFirstStep.delete(event.sessionID);
    if (event.first && !alreadyReset) {
      await onNewTurn(event.sessionID);
    }
  });

  await ctx.session.hook('experimental.idle', (event) => {
    resetBeforeFirstStep.delete(event.sessionID);
  });

  const clearForEvent = (event: SessionEvent): void => {
    if (event.sessionID !== undefined) {
      resetBeforeFirstStep.delete(event.sessionID);
    }
  };
  options.sessionEvents?.on('session.revert.staged', clearForEvent);
  options.sessionEvents?.on('session.revert.committed', clearForEvent);
  options.sessionEvents?.on('session.revert.cleared', clearForEvent);
  options.sessionEvents?.on('session.deleted', clearForEvent);
}
