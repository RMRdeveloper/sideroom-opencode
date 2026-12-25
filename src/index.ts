import { Plugin } from '@opencode/plugin';
import { createSideroomBus } from './shared/bus.ts';
import { registerAsk, type AskSubmission } from './extensions/ask/index.ts';
import { registerExplain } from './extensions/explain/index.ts';
import { registerGuidelineReview, registerGuidelines } from './extensions/guidelines/index.ts';
import { registerJev } from './extensions/jev/index.ts';
import { registerModifiedFiles } from './extensions/modified-files/index.ts';
import { registerMonorepoSkills } from './extensions/monorepo-skills/index.ts';
import { registerPersona } from './extensions/persona/index.ts';
import { registerRules } from './extensions/rules/index.ts';
import { registerPackagedSkills } from './extensions/skills-pack/index.ts';
import { registerTodo } from './extensions/todo/index.ts';
import { SideroomRpc } from './rpc.ts';
import {
  loadSideroomConfig,
  sideroomConfigPath,
} from './shared/config.ts';
import { resolveSideroomConfigDir } from './shared/paths.ts';
import { createSessionEvents } from './shared/session-events.ts';
import { sessionParentID } from './shared/session-info.ts';
import { createTuiPresence } from './shared/tui-presence.ts';

function toJsonRecord(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function readStringField(input: unknown, field: string): string {
  if (typeof input !== 'object' || input === null) {
    return '';
  }
  const value = (input as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : '';
}

export default Plugin.define({
  id: 'sideroom',
  async setup(ctx) {
    const bus = createSideroomBus();
    const tuiPresence = createTuiPresence();
    const sessionEvents = createSessionEvents(ctx);
    const configWarnings = loadSideroomConfig(
      sideroomConfigPath(resolveSideroomConfigDir()),
      ctx.options,
    ).warnings;
    const isSessionRunning = (sessionID: string): boolean =>
      sessionEvents.isRunning(sessionID);
    const isInteractive = async (sessionID: string): Promise<boolean> => {
      if (!tuiPresence.canShow(sessionID)) {
        return false;
      }
      const parentID = await sessionParentID(ctx, sessionID);
      return parentID === undefined;
    };

    let emitEvent: (
      name:
        | 'boardUpdated'
        | 'filesUpdated'
        | 'askRequested'
        | 'askResolved'
        | 'jevUpdated',
      data: Record<string, unknown>,
    ) => void = () => {};

    await registerPackagedSkills(ctx);
    await registerMonorepoSkills(ctx);
    await registerPersona(ctx);
    await registerExplain(ctx);
    await registerGuidelines(ctx, bus, {
      sessionEvents,
      isSessionRunning,
      skipReview: true,
    });
    await registerRules(ctx, bus, { sessionEvents, isSessionRunning });
    const isSubagent = async (sessionID: string): Promise<boolean> =>
      (await sessionParentID(ctx, sessionID)) !== undefined;

    await registerGuidelineReview(ctx, bus, {
      sessionEvents,
      isSessionRunning,
      isSubagent,
    });

    const todo = await registerTodo(ctx, {
      isInteractive,
      sessionEvents,
      isSessionRunning,
      onBoardUpdated: (payload) => {
        emitEvent('boardUpdated', {
          sessionID: payload.sessionID,
          items: payload.items,
        });
      },
    });

    const modifiedFiles = await registerModifiedFiles(ctx, {
      sessionEvents,
      onFilesUpdated: (payload) => {
        emitEvent('filesUpdated', {
          sessionID: payload.sessionID,
          files: payload.files,
          cwd: payload.cwd,
        });
      },
    });

    const ask = await registerAsk(ctx, {
      isInteractive,
      onAskRequested: (request) => {
        emitEvent('askRequested', {
          requestId: request.requestId,
          sessionID: request.sessionID,
          questions: request.questions,
        });
      },
      onAskResolved: (payload) => {
        emitEvent('askResolved', {
          requestId: payload.requestId,
          sessionID: payload.sessionID,
        });
      },
    });

    const jev = await registerJev(ctx, bus, {
      sessionEvents,
      isSessionRunning,
      isSubagent,
      onJevUpdated: (snapshot) => {
        emitEvent('jevUpdated', { ...snapshot });
      },
    });

    const rpcRegistration = await ctx.rpc.register(SideroomRpc, {
      tuiAttach: async (input) => {
        const clientId = readStringField(input, 'clientId');
        const activeSessionID = readStringField(input, 'activeSessionID');
        tuiPresence.attach(
          clientId,
          activeSessionID.length > 0 ? activeSessionID : undefined,
        );
        return { ok: true };
      },
      tuiDetach: async (input) => {
        const clientId = readStringField(input, 'clientId');
        tuiPresence.detach(clientId);
        return { ok: true };
      },
      getBoard: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        const items = await todo.loadItems(sessionID);
        return toJsonRecord({ sessionID, items });
      },
      getModifiedFiles: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        const files = await modifiedFiles.getFiles(sessionID);
        return toJsonRecord({
          sessionID,
          files,
          cwd: ctx.location.directory,
        });
      },
      clearModifiedFiles: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        await modifiedFiles.clearFiles(sessionID);
        return { ok: true };
      },
      getPendingAsk: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        const pending = ask.getPending(sessionID);
        return toJsonRecord({ pending: pending ?? null });
      },
      submitAsk: async (input) => {
        const submission = input as unknown as AskSubmission;
        const ok = ask.submit(submission);
        return { ok };
      },
      getJevState: async () => {
        return toJsonRecord(jev.getSnapshot());
      },
      setJevKey: async (input) => {
        const apiKey = readStringField(input, 'apiKey');
        return toJsonRecord(jev.setApiKey(apiKey));
      },
      clearJevKey: async () => {
        return toJsonRecord(jev.clearApiKey());
      },
      retryJev: async () => {
        return toJsonRecord(jev.retry());
      },
      getConfigWarnings: async () => {
        return toJsonRecord({ warnings: configWarnings });
      },
    });

    emitEvent = (name, data) => {
      void rpcRegistration.events.emit(name, toJsonRecord(data));
    };

    return async () => {
      tuiPresence.clear();
      sessionEvents.dispose();
      jev.dispose();
      await rpcRegistration.dispose();
    };
  },
});
