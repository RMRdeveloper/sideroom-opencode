import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { PACKAGE_ROOT, resolveSideroomConfigDir } from '../../shared/paths.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { connectSession, type VisualBridge } from './bridge.ts';
import {
  cleanLabel,
  type PendingSelection,
  type SessionDescriptor,
  type VisualSelection,
} from './model.ts';
import { ensurePairing, pairingAddress, readPairing } from './pairing.ts';
import { discoverProjects } from './projects.ts';
import {
  bindProjectInStore,
  createVisualStore,
  prepareContextFromStore,
  receiveSelectionInStore,
  restoreStoreFromSerialized,
  type VisualStore,
} from './session.ts';
import { registerVisualSetup } from './setup.ts';
import { candidateIsCurrent } from './source.ts';

const PENDING_STORAGE_PREFIX = 'sideroom:visual:pending:';
const BINDINGS_STORAGE_PREFIX = 'sideroom:visual:bindings:';

export const BROWSER_EXTENSION_DIRECTORY = join(
  PACKAGE_ROOT,
  'assets',
  'visual-context',
  'browser',
);

export interface VisualStateSnapshot {
  readonly sessionID: string;
  readonly connected: boolean;
  readonly pending: readonly PendingSelection[];
  readonly browserExtensionDir: string;
  readonly pairingAddress?: string;
}

export interface VisualController {
  readonly getState: (sessionID: string) => Promise<VisualStateSnapshot>;
  readonly pair: (sessionID: string) => Promise<VisualStateSnapshot>;
  readonly stop: (sessionID: string) => Promise<VisualStateSnapshot>;
  readonly clear: (sessionID: string) => Promise<VisualStateSnapshot>;
  readonly receiveSelection: (
    sessionID: string,
    selection: VisualSelection,
  ) => Promise<{ readonly candidates: number }>;
  readonly chooseCandidate: (input: {
    readonly sessionID: string;
    readonly selectionId: string;
    readonly candidatePath?: string;
    readonly startLine?: number;
    readonly endLine?: number;
    readonly remove?: boolean;
  }) => Promise<{ readonly state: VisualStateSnapshot; readonly warning?: string }>;
  readonly discoverProjects: () => ReturnType<typeof discoverProjects>;
  readonly associateProject: (input: {
    readonly sessionID: string;
    readonly project: string;
    readonly page: string;
  }) => Promise<VisualStateSnapshot>;
  readonly dispose: () => Promise<void>;
}

export interface RegisterVisualContextOptions {
  readonly configDir?: string;
  readonly onVisualUpdated?: (snapshot: VisualStateSnapshot) => void;
}

export async function registerVisualContext(
  ctx: Plugin.Context,
  options: RegisterVisualContextOptions = {},
): Promise<VisualController> {
  const configDir = options.configDir ?? resolveSideroomConfigDir();
  const stores = createSessionRegistry<VisualStore>(createVisualStore);
  const instanceId = randomUUID();
  let bridge: VisualBridge | undefined;
  let activeSessionID: string | undefined;
  let activeRevision = randomUUID();

  const ensureLoaded = async (sessionID: string): Promise<VisualStore> => {
    const store = stores.get(sessionID);
    if (store.loaded) {
      return store;
    }
    store.loaded = true;
    const [pendingData, bindingsData] = await Promise.all([
      ctx.storage.get(`${PENDING_STORAGE_PREFIX}${sessionID}`),
      ctx.storage.get(`${BINDINGS_STORAGE_PREFIX}${sessionID}`),
    ]);
    restoreStoreFromSerialized({
      store,
      cwd: ctx.location.directory,
      pendingData,
      bindingsData,
    });
    return store;
  };

  const persistStore = async (
    sessionID: string,
    store: VisualStore,
  ): Promise<void> => {
    await Promise.all([
      ctx.storage.set(`${PENDING_STORAGE_PREFIX}${sessionID}`, {
        pending: store.pending,
      } as never),
      ctx.storage.set(`${BINDINGS_STORAGE_PREFIX}${sessionID}`, {
        bindings: store.bindings,
      } as never),
    ]);
  };

  const buildSnapshot = (
    sessionID: string,
    store: VisualStore,
    address?: string,
  ): VisualStateSnapshot => ({
    sessionID,
    connected: bridge !== undefined,
    pending: store.pending,
    browserExtensionDir: BROWSER_EXTENSION_DIRECTORY,
    ...(address !== undefined ? { pairingAddress: address } : {}),
  });

  const emitUpdate = (sessionID: string, store: VisualStore): VisualStateSnapshot => {
    const snapshot = buildSnapshot(sessionID, store);
    options.onVisualUpdated?.(snapshot);
    return snapshot;
  };

  const makeDescriptor = (sessionID: string): SessionDescriptor => ({
    id: instanceId,
    revision: activeRevision,
    name: cleanLabel(sessionID, 160),
    project: cleanLabel(ctx.location.directory, 512),
    environment:
      process.platform === 'win32'
        ? 'Windows'
        : process.env.WSL_DISTRO_NAME
          ? `WSL (${cleanLabel(process.env.WSL_DISTRO_NAME, 140)})`
          : process.platform,
  });

  const openBridgeForSession = async (
    sessionID: string,
    identity: Awaited<ReturnType<typeof ensurePairing>>,
  ): Promise<void> => {
    activeSessionID = sessionID;
    activeRevision = randomUUID();
    const descriptor = makeDescriptor(sessionID);
    if (bridge !== undefined) {
      bridge.update(descriptor);
      return;
    }
    bridge = await connectSession({
      identity,
      session: descriptor,
      onSelection: (selection, revision) => {
        if (revision !== activeRevision || activeSessionID === undefined) {
          throw new Error('The destination OpenCode session changed.');
        }
        const targetSession = activeSessionID;
        const store = stores.get(targetSession);
        const receipt = receiveSelectionInStore({
          store,
          cwd: ctx.location.directory,
          selection,
        });
        void persistStore(targetSession, store);
        emitUpdate(targetSession, store);
        return receipt;
      },
      onError: () => {},
    });
  };

  await registerVisualSetup(ctx, async ({ sessionID, project, page, cwd }) => {
    const store = await ensureLoaded(sessionID);
    bindProjectInStore({ store, cwd, project, page });
    await persistStore(sessionID, store);
    emitUpdate(sessionID, store);
  });

  await ctx.session.hook('prompt', async (event) => {
    activeSessionID = event.sessionID;
    const identity = readPairing(configDir);
    if (identity !== undefined && bridge === undefined) {
      try {
        await openBridgeForSession(event.sessionID, identity);
      } catch {
        bridge = undefined;
      }
    } else if (bridge !== undefined) {
      activeRevision = randomUUID();
      bridge.update(makeDescriptor(event.sessionID));
    }

    const trimmed = event.prompt.text.trimStart();
    if (/^[!/]/u.test(trimmed)) {
      return;
    }
    const store = await ensureLoaded(event.sessionID);
    const prepared = prepareContextFromStore({
      store,
      cwd: ctx.location.directory,
    });
    if (prepared === undefined) {
      return;
    }
    event.prompt.text = `${event.prompt.text}\n\n${prepared.text}`;
    store.pending = store.pending.filter(
      (entry) => !prepared.selectionIds.includes(entry.selection.id),
    );
    await persistStore(event.sessionID, store);
    emitUpdate(event.sessionID, store);
  });

  return {
    async getState(sessionID) {
      const store = await ensureLoaded(sessionID);
      const existing = readPairing(configDir);
      return buildSnapshot(
        sessionID,
        store,
        existing === undefined ? undefined : pairingAddress(existing),
      );
    },
    async pair(sessionID) {
      const store = await ensureLoaded(sessionID);
      const identity = await ensurePairing(configDir);
      await openBridgeForSession(sessionID, identity);
      const snapshot = buildSnapshot(sessionID, store, pairingAddress(identity));
      options.onVisualUpdated?.(snapshot);
      return snapshot;
    },
    async stop(sessionID) {
      const previous = bridge;
      bridge = undefined;
      await previous?.close();
      const store = await ensureLoaded(sessionID);
      return emitUpdate(sessionID, store);
    },
    async clear(sessionID) {
      const store = await ensureLoaded(sessionID);
      store.pending = [];
      await persistStore(sessionID, store);
      return emitUpdate(sessionID, store);
    },
    async receiveSelection(sessionID, selection) {
      const store = await ensureLoaded(sessionID);
      const receipt = receiveSelectionInStore({
        store,
        cwd: ctx.location.directory,
        selection,
      });
      await persistStore(sessionID, store);
      emitUpdate(sessionID, store);
      return receipt;
    },
    async chooseCandidate({
      sessionID,
      selectionId,
      candidatePath,
      startLine,
      endLine,
      remove,
    }) {
      const store = await ensureLoaded(sessionID);
      const entry = store.pending.find(
        (item) => item.selection.id === selectionId,
      );
      if (entry === undefined) {
        return { state: buildSnapshot(sessionID, store) };
      }
      if (remove === true) {
        store.pending = store.pending.filter(
          (item) => item.selection.id !== selectionId,
        );
        await persistStore(sessionID, store);
        return { state: emitUpdate(sessionID, store) };
      }
      const candidate =
        candidatePath === undefined
          ? undefined
          : entry.resolution.candidates.find(
            (item) =>
              item.path === candidatePath &&
              item.startLine === startLine &&
              item.endLine === endLine,
          );
      if (
        candidate !== undefined &&
        !candidateIsCurrent(ctx.location.directory, candidate)
      ) {
        return {
          state: buildSnapshot(sessionID, store),
          warning:
            'The source changed. Select the element again in your browser.',
        };
      }
      store.pending = store.pending.map((item) =>
        item.selection.id === selectionId
          ? { ...item, chosen: candidate }
          : item,
      );
      await persistStore(sessionID, store);
      return { state: emitUpdate(sessionID, store) };
    },
    discoverProjects() {
      return discoverProjects(ctx.location.directory);
    },
    async associateProject({ sessionID, project, page }) {
      const store = await ensureLoaded(sessionID);
      bindProjectInStore({
        store,
        cwd: ctx.location.directory,
        project,
        page,
      });
      await persistStore(sessionID, store);
      return emitUpdate(sessionID, store);
    },
    async dispose() {
      const previous = bridge;
      bridge = undefined;
      await previous?.close();
    },
  };
}
