import type { Plugin } from '@opencode/plugin';
import {
  extractMutationOperations,
  isFileMutationTool,
  type MutationOperation,
} from '../../shared/opencode-tools.ts';
import { completedToolCalls } from '../../shared/session-history.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import {
  FILE_TOOL_NAME,
  type ModifiedFile,
  readModifiedFilesSnapshot,
  recordModifiedFile,
  resolveModifiedPath,
} from './model.ts';

const STORAGE_PREFIX = 'sideroom:modified-files:';

interface ModifiedFilesState {
  files: readonly ModifiedFile[];
  loaded: boolean;
}

export interface ModifiedFilesController {
  readonly getFiles: (sessionID: string) => Promise<readonly ModifiedFile[]>;
  readonly clearFiles: (sessionID: string) => Promise<void>;
}

export interface RegisterModifiedFilesOptions {
  readonly sessionEvents?: SessionEvents;
  readonly onFilesUpdated: (payload: {
    readonly sessionID: string;
    readonly files: readonly ModifiedFile[];
    readonly cwd: string;
  }) => void;
}

export async function registerModifiedFiles(
  ctx: Plugin.Context,
  options: RegisterModifiedFilesOptions,
): Promise<ModifiedFilesController> {
  const sessions = createSessionRegistry<ModifiedFilesState>(
    () => ({ files: [], loaded: false }),
    (source) => ({
      files: source.files.map((file) => ({ ...file })),
      loaded: true,
    }),
  );

  const ensureLoaded = async (
    sessionID: string,
  ): Promise<ModifiedFilesState> => {
    const state = sessions.get(sessionID);
    if (state.loaded) {
      return state;
    }
    state.loaded = true;
    const stored = await ctx.storage.get(`${STORAGE_PREFIX}${sessionID}`);
    const parsed = readModifiedFilesSnapshot(stored);
    if (parsed !== undefined) {
      state.files = parsed;
    }
    return state;
  };

  const commit = async (
    sessionID: string,
    files: readonly ModifiedFile[],
  ): Promise<void> => {
    const state = sessions.get(sessionID);
    state.files = files;
    state.loaded = true;
    await ctx.storage.set(`${STORAGE_PREFIX}${sessionID}`, {
      files: files.map((file) => ({ ...file })),
    });
    options.onFilesUpdated({
      sessionID,
      files,
      cwd: ctx.location.directory,
    });
  };

  const recordOperations = (
    files: readonly ModifiedFile[],
    operations: readonly MutationOperation[],
    cwd: string,
  ): readonly ModifiedFile[] => {
    let next = files;
    for (const operation of operations) {
      if (operation.kind === 'delete') {
        continue;
      }
      const resolved = resolveModifiedPath(cwd, operation.path);
      if (resolved === undefined) {
        continue;
      }
      const toolName =
        operation.kind === 'write'
          ? FILE_TOOL_NAME.write
          : FILE_TOOL_NAME.edit;
      next = recordModifiedFile(next, resolved, toolName);
    }
    return next;
  };

  await ctx.tool.hook('execute.after', async (event) => {
    if (event.status !== 'completed' || !isFileMutationTool(event.tool)) {
      return;
    }
    const operations = extractMutationOperations(event.tool, event.input);
    if (operations.length === 0) {
      return;
    }
    const state = await ensureLoaded(event.sessionID);
    const next = recordOperations(
      state.files,
      operations,
      ctx.location.directory,
    );
    if (next !== state.files) {
      await commit(event.sessionID, next);
    }
  });

  const reconstructEvent = async (event: {
    readonly sessionID: string | undefined;
  }): Promise<void> => {
    if (event.sessionID === undefined) {
      return;
    }
    const messages = await ctx.session.context({
      sessionID: event.sessionID as never,
    });
    let files: readonly ModifiedFile[] = [];
    for (const call of completedToolCalls(messages)) {
      if (!isFileMutationTool(call.name)) {
        continue;
      }
      files = recordOperations(
        files,
        extractMutationOperations(call.name, call.input),
        ctx.location.directory,
      );
    }
    await commit(event.sessionID, files);
  };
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

  return {
    async getFiles(sessionID) {
      const state = await ensureLoaded(sessionID);
      return state.files;
    },
    async clearFiles(sessionID) {
      await commit(sessionID, []);
    },
  };
}
