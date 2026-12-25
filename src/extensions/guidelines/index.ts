import type { Plugin } from '@opencode/plugin';
import type { SideroomBus } from '../../shared/bus.ts';
import {
  loadSideroomSettings,
  sideroomConfigPath,
  type SideroomSettings,
} from '../../shared/config.ts';
import { resolveSideroomConfigDir } from '../../shared/paths.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { registerTurnStart } from '../../shared/turn-lifecycle.ts';
import { GUIDELINE_SKILL_PATH, GUIDELINES_TOOL_NAME } from './catalog.ts';
import { executeGuidelines } from './execute.ts';
import {
  advanceGuidelineTurn,
  createGuidelineReadState,
  registerGuidelineGuard,
  resetGuidelineReadState,
} from './guard.ts';
import { GUIDELINES_REMINDER, GUIDELINES_REMINDER_HEADING } from './prompt.ts';
import { registerReviewGuard } from './review.ts';

export interface GuidelinesExtensionOptions {
  readonly loadSettings?: () => SideroomSettings;
  readonly hasTestSetup?: (cwd: string) => boolean;
  readonly skipReview?: boolean;
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly isSubagent?: (sessionID: string) => Promise<boolean>;
}

const GUIDELINES_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    path: {
      type: 'string',
      minLength: 1,
      description: 'Path of the file you will change; the file need not exist.',
    },
    paths: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
      description:
        'Optional list of target file paths to load multiple language guides in one call.',
    },
    force: {
      type: 'boolean',
      description:
        'Optional flag to reload the complete contract and language guides even if already active.',
    },
  },
  additionalProperties: false,
} as const;

export async function registerGuidelines(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: GuidelinesExtensionOptions = {},
): Promise<void> {
  const configPath = sideroomConfigPath(resolveSideroomConfigDir());
  const readSettings =
    options.loadSettings ?? (() => loadSideroomSettings(configPath, ctx.options));
  const sessions = createSessionRegistry(createGuidelineReadState);

  await registerGuidelineGuard(ctx, sessions, {
    isGateUnrecognized: () => readSettings().guidelines.gateUnrecognized,
  });

  await ctx.tool.transform((editor) => {
    editor.add({
      name: GUIDELINES_TOOL_NAME,
      description:
        'Before write, edit, or patch of a source file, load the complete Sideroom coding skill and the language guide for the target path (or multiple paths in one call). Unsupported languages load only the general skill. Call directly, not from another tool. Reuse loaded guides across this session; reload after compaction, a fork, or a new session. Full reads of the packaged documents through read remain supported.',
      input: GUIDELINES_INPUT_SCHEMA,
      async execute(rawInput, toolCtx) {
        toolCtx.signal.throwIfAborted();
        const params = normalizeParams(rawInput);
        const readState = sessions.get(toolCtx.sessionID);
        const loadedPaths = new Set(readState.languageGuidesRead);
        if (readState.skillRead) {
          loadedPaths.add(GUIDELINE_SKILL_PATH);
        }
        const targets = collectTargets(params.path, params.paths);
        const loaded = executeGuidelines(targets, {
          loadedPaths,
          force: params.force === true,
          cwd: ctx.location.directory,
          trustedProject: true,
        });
        toolCtx.signal.throwIfAborted();

        readState.pendingLoads.set(toolCtx.id, {
          content: loaded.content.map((part) => ({ ...part })),
          details: { paths: [...loaded.details.paths] },
        });
        return {
          content: loaded.content,
          metadata: { paths: [...loaded.details.paths] },
        };
      },
    });
  });

  if (options.skipReview !== true) {
    await registerGuidelineReview(ctx, bus, {
      ...options,
      loadSettings: readSettings,
    });
  }

  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(
      event.system,
      GUIDELINES_REMINDER_HEADING,
      GUIDELINES_REMINDER,
    );
  });

  await registerTurnStart(ctx, options, (sessionID) => {
    const settings = readSettings();
    advanceGuidelineTurn(
      sessions.get(sessionID),
      settings.guidelines.ttlTurns,
    );
  });

  const resetSession = (event: {
    readonly sessionID: string | undefined;
  }): void => {
    if (event.sessionID === undefined) {
      return;
    }
    resetGuidelineReadState(sessions.get(event.sessionID));
  };
  options.sessionEvents?.on('session.compaction.ended', resetSession);
  options.sessionEvents?.on('session.forked', resetSession);
  options.sessionEvents?.on('session.revert.staged', resetSession);
  options.sessionEvents?.on('session.revert.committed', resetSession);
  options.sessionEvents?.on('session.revert.cleared', resetSession);
  options.sessionEvents?.on('session.deleted', (event) => {
    if (event.sessionID !== undefined) {
      sessions.delete(event.sessionID);
    }
  });
}

export async function registerGuidelineReview(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: GuidelinesExtensionOptions = {},
): Promise<void> {
  const configPath = sideroomConfigPath(resolveSideroomConfigDir());
  const readSettings =
    options.loadSettings ?? (() => loadSideroomSettings(configPath, ctx.options));
  await registerReviewGuard(ctx, bus, {
    loadSettings: readSettings,
    hasTestSetup: options.hasTestSetup,
    sessionEvents: options.sessionEvents,
    isSessionRunning: options.isSessionRunning,
    isSubagent: options.isSubagent,
  });
}

function normalizeParams(raw: unknown): {
  readonly path?: string;
  readonly paths?: readonly string[];
  readonly force?: boolean;
} {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  return {
    path: typeof record.path === 'string' ? record.path : undefined,
    paths: Array.isArray(record.paths)
      ? record.paths.filter((entry): entry is string => typeof entry === 'string')
      : undefined,
    force: record.force === true,
  };
}

function collectTargets(
  path: string | undefined,
  paths: readonly string[] | undefined,
): string[] {
  const collected: string[] = [];
  if (typeof path === 'string' && path.trim().length > 0) {
    collected.push(path.trim());
  }
  if (Array.isArray(paths)) {
    for (const entry of paths) {
      if (typeof entry === 'string' && entry.trim().length > 0) {
        collected.push(entry.trim());
      }
    }
  }
  return collected;
}
