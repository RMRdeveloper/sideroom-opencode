import { Plugin } from '@opencode/plugin';
import { createSideroomBus } from './shared/bus.ts';
import { registerAsk, type AskSubmission } from './extensions/ask/index.ts';
import { registerExplain } from './extensions/explain/index.ts';
import { registerGuidelines } from './extensions/guidelines/index.ts';
import { registerJev } from './extensions/jev/index.ts';
import { registerModifiedFiles } from './extensions/modified-files/index.ts';
import { registerMonorepoSkills } from './extensions/monorepo-skills/index.ts';
import { registerPersona } from './extensions/persona/index.ts';
import { registerRules } from './extensions/rules/index.ts';
import { registerPackagedSkills } from './extensions/skills-pack/index.ts';
import { registerTodo } from './extensions/todo/index.ts';
import { registerVisualContext } from './extensions/visual-context/index.ts';
import { SideroomRpc } from './rpc.ts';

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
    const attachedTuiClients = new Set<string>();
    const isInteractive = () => attachedTuiClients.size > 0;

    let emitEvent: (
      name:
        | 'boardUpdated'
        | 'filesUpdated'
        | 'askRequested'
        | 'askResolved'
        | 'jevUpdated'
        | 'visualUpdated',
      data: Record<string, unknown>,
    ) => void = () => {};

    await registerPackagedSkills(ctx);
    await registerMonorepoSkills(ctx);
    await registerPersona(ctx);
    await registerExplain(ctx);
    await registerRules(ctx, bus);
    await registerGuidelines(ctx, bus);

    const todo = await registerTodo(ctx, {
      isInteractive,
      onBoardUpdated: (payload) => {
        emitEvent('boardUpdated', {
          sessionID: payload.sessionID,
          items: payload.items,
        });
      },
    });

    const modifiedFiles = await registerModifiedFiles(ctx, {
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
      onJevUpdated: (snapshot) => {
        emitEvent('jevUpdated', { ...snapshot });
      },
    });

    const visual = await registerVisualContext(ctx, {
      onVisualUpdated: (snapshot) => {
        emitEvent('visualUpdated', { ...snapshot });
      },
    });

    const rpcRegistration = await ctx.rpc.register(SideroomRpc, {
      tuiAttach: async (input) => {
        const clientId = readStringField(input, 'clientId');
        if (clientId.length > 0) {
          attachedTuiClients.add(clientId);
        }
        return { ok: true };
      },
      tuiDetach: async (input) => {
        const clientId = readStringField(input, 'clientId');
        attachedTuiClients.delete(clientId);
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
      getVisualState: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        return toJsonRecord(await visual.getState(sessionID));
      },
      pairVisual: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        return toJsonRecord(await visual.pair(sessionID));
      },
      stopVisual: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        return toJsonRecord(await visual.stop(sessionID));
      },
      clearVisual: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        return toJsonRecord(await visual.clear(sessionID));
      },
      chooseVisualCandidate: async (input) => {
        const payload = input as {
          readonly sessionID: string;
          readonly selectionId: string;
          readonly candidatePath?: string;
          readonly startLine?: number;
          readonly endLine?: number;
          readonly remove?: boolean;
        };
        return toJsonRecord(await visual.chooseCandidate(payload));
      },
      discoverVisualProjects: async () => {
        return toJsonRecord({ discovery: visual.discoverProjects() });
      },
      associateVisualProject: async (input) => {
        const sessionID = readStringField(input, 'sessionID');
        const project = readStringField(input, 'project');
        const page = readStringField(input, 'page');
        return toJsonRecord(
          await visual.associateProject({ sessionID, project, page }),
        );
      },
    });

    emitEvent = (name, data) => {
      void rpcRegistration.events.emit(name, toJsonRecord(data));
    };

    return async () => {
      attachedTuiClients.clear();
      jev.dispose();
      await visual.dispose();
      await rpcRegistration.dispose();
    };
  },
});
