import type { Plugin } from '@opencode/plugin';
import type { SideroomBus } from '../../shared/bus.ts';
import {
  loadSideroomSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import { resolveSideroomConfigDir } from '../../shared/paths.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createFetchTransport, type JevTransport } from './client.ts';
import {
  createJevGlobalState,
  guardStatus,
  JEV_STATUS,
  type JevStatus,
  registerJevGuard,
  resetJevGlobal,
  syncKeyFingerprint,
} from './guard.ts';
import {
  clearStoredKey,
  configPathFor,
  resolveApiKey,
  storeApiKey,
} from './key.ts';
import {
  formatJevCommandHelp,
  formatJevStatusReport,
  JEV_COMMAND_NAME,
  parseJevCommand,
} from './status.ts';

export interface JevSnapshot {
  readonly status: JevStatus;
  readonly model: string;
  readonly calls: number;
  readonly origin: 'environment' | 'config' | null;
  readonly cutoff: number;
  readonly gate: number;
  readonly mutedRules: readonly string[];
}

export interface JevController {
  readonly getSnapshot: () => JevSnapshot;
  readonly setApiKey: (apiKey: string) => JevSnapshot;
  readonly clearApiKey: () => JevSnapshot;
  readonly retry: () => JevSnapshot;
  readonly dispose: () => void;
}

export interface RegisterJevOptions {
  readonly configDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly loadSettings?: () => SideroomSettings;
  readonly transport?: JevTransport;
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly isSubagent?: (sessionID: string) => Promise<boolean>;
  readonly onJevUpdated?: (snapshot: JevSnapshot) => void;
}

export async function registerJev(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: RegisterJevOptions = {},
): Promise<JevController> {
  const configPath = configPathFor(
    options.configDir ?? resolveSideroomConfigDir(),
  );
  const env = options.env ?? process.env;
  const readSettings =
    options.loadSettings ?? (() => loadSideroomSettings(configPath, ctx.options));
  const globalState = createJevGlobalState();

  const readKey = () => resolveApiKey(env, configPath);

  const getSnapshot = (): JevSnapshot => {
    const resolved = readKey();
    syncKeyFingerprint(globalState, resolved?.key);
    const settings = readSettings();
    const status =
      resolved?.key === undefined ? JEV_STATUS.noKey : guardStatus(globalState);
    return {
      status,
      model: globalState.lastModel ?? settings.jev.model,
      calls: globalState.calls,
      origin: resolved?.origin ?? null,
      cutoff: settings.jev.cutoff,
      gate: settings.jev.gate,
      mutedRules: settings.jev.calibrate
        ? [...globalState.metrics.muted()].sort()
        : [],
    };
  };

  const notify = (): JevSnapshot => {
    const snapshot = getSnapshot();
    options.onJevUpdated?.(snapshot);
    return snapshot;
  };

  const transport: JevTransport =
    options.transport ??
    ((request) => {
      const { endpoint, timeoutMs } = readSettings().jev;
      return createFetchTransport({ endpoint, timeoutMs })(request);
    });

  const guard = await registerJevGuard(ctx, bus, globalState, {
    apiKey: () => readKey()?.key,
    transport,
    loadSettings: readSettings,
    sessionEvents: options.sessionEvents,
    isSessionRunning: options.isSessionRunning,
    isSubagent: options.isSubagent,
    report: () => {
      notify();
    },
  });

  await ctx.command.transform((editor) => {
    editor.add({
      name: JEV_COMMAND_NAME,
      description:
        'Show Jev review status, key source, model and call counters [status|help].',
      async execute(input) {
        const parsed = parseJevCommand(input.prompt.text);
        if (parsed.kind === 'unknown') {
          throw new Error(
            `Unknown /${JEV_COMMAND_NAME} argument: ${parsed.verb}. Use /${JEV_COMMAND_NAME} status or /${JEV_COMMAND_NAME} help.`,
          );
        }
        const text =
          parsed.kind === 'help'
            ? formatJevCommandHelp()
            : formatJevStatusReport(getSnapshot());
        await ctx.session.synthetic({
          sessionID: input.sessionID,
          text,
          description: 'Jev status',
          delivery: input.delivery,
          resume: false,
        });
      },
    });
  });

  return {
    getSnapshot,
    setApiKey(apiKey) {
      storeApiKey(configPath, apiKey);
      resetJevGlobal(globalState);
      guard.resetAll();
      return notify();
    },
    clearApiKey() {
      clearStoredKey(configPath);
      resetJevGlobal(globalState);
      guard.resetAll();
      return notify();
    },
    retry() {
      resetJevGlobal(globalState);
      guard.resetAll();
      return notify();
    },
    dispose() {
      guard.cancelAll();
    },
  };
}
