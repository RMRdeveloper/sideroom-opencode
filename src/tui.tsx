import { randomUUID } from 'node:crypto';
import { createSignal } from 'solid-js';
import { Plugin } from '@opencode/plugin/tui';
import type { AskQuestion } from './extensions/ask/model.ts';
import type { JevSnapshot } from './extensions/jev/index.ts';
import type { ModifiedFile } from './extensions/modified-files/model.ts';
import type { TodoItem } from './extensions/todo/model.ts';
import type { VisualStateSnapshot } from './extensions/visual-context/index.ts';
import { SideroomRpc } from './rpc.ts';
import { AskDialog } from './tui/ask-dialog.tsx';
import { BoardOverlay } from './tui/board-overlay.tsx';
import { ComposerTopWidget, SidebarBoard } from './tui/board-widget.tsx';
import { FilesOverlay } from './tui/files-overlay.tsx';
import { startHeartbeat } from './tui/heartbeat.ts';
import { openJevMenu } from './tui/jev-overlay.tsx';
import { formatJevFooterLabel } from './tui/view-models.ts';
import { openVisualMenu } from './tui/visual-overlay.tsx';

interface TuiLocation {
  readonly directory: string;
  readonly workspaceID?: string;
}

const MODAL_DIALOG_OPTIONS = { size: 'large', centered: true } as const;
const TUI_HEARTBEAT_MS = 2_000;

export default Plugin.define({
  id: 'sideroom',
  async setup(context) {
    const clientId = randomUUID();
    const rpc = context.client.rpc(SideroomRpc);

    const [boards, setBoards] = createSignal<Record<string, readonly TodoItem[]>>(
      {},
    );
    const [filesBySession, setFilesBySession] = createSignal<
      Record<string, { readonly files: readonly ModifiedFile[]; readonly cwd: string }>
    >({});
    const [visualBySession, setVisualBySession] = createSignal<
      Record<string, VisualStateSnapshot>
    >({});
    const [jevState, setJevState] = createSignal<JevSnapshot>({
      status: 'noKey',
      model: 'jev-latest',
      calls: 0,
      origin: null,
      cutoff: 0.8,
      gate: 0.6,
      mutedRules: [],
    });

    const activeSessionID = (): string | undefined => {
      const route = context.ui.router.current();
      return route.type === 'session' ? route.sessionID : undefined;
    };

    const locations = new Map<string, TuiLocation>();
    let requestHeartbeat = (): void => {};
    const locationKey = (location: TuiLocation): string =>
      `${location.directory}\u0000${location.workspaceID ?? ''}`;
    const rememberLocation = (location: TuiLocation): void => {
      const key = locationKey(location);
      if (locations.has(key)) {
        return;
      }
      locations.set(key, location);
      requestHeartbeat();
    };
    const locationForSession = (sessionID: string | undefined): TuiLocation => {
      if (sessionID !== undefined) {
        const session = context.data.session.get(sessionID);
        if (session !== undefined) {
          return session.location;
        }
      }
      return context.location ?? context.data.location.default();
    };
    const activeLocation = (): TuiLocation => locationForSession(activeSessionID());
    const rememberSessionLocation = (sessionID: string): TuiLocation => {
      const location = locationForSession(sessionID);
      rememberLocation(location);
      return location;
    };
    if (context.location !== undefined) {
      locations.set(locationKey(context.location), context.location);
    }

    type SideroomOverlay = 'board' | 'files';
    let activeOverlay: SideroomOverlay | undefined;
    const closeOverlay = () => {
      activeOverlay = undefined;
      context.ui.dialog.clear();
    };
    const showOverlay = (
      kind: SideroomOverlay,
      render: Parameters<typeof context.ui.dialog.show>[0],
    ) => {
      activeOverlay = kind;
      context.ui.dialog.show(render, () => {
        if (activeOverlay === kind) {
          activeOverlay = undefined;
        }
      });
      context.ui.dialog.set(MODAL_DIALOG_OPTIONS);
    };

    const hydratedSessions = new Set<string>();
    const pendingHydration = new Set<string>();
    const hydrateSession = async (sessionID: string): Promise<void> => {
      if (hydratedSessions.has(sessionID)) {
        return;
      }
      hydratedSessions.add(sessionID);
      const location = rememberSessionLocation(sessionID);
      try {
        const [boardRes, filesRes, visualRes, askRes] = await Promise.all([
          rpc.getBoard({ sessionID }, { location }),
          rpc.getModifiedFiles({ sessionID }, { location }),
          rpc.getVisualState({ sessionID }, { location }),
          rpc.getPendingAsk({ sessionID }, { location }),
        ]);
        const boardData = boardRes as { items?: readonly TodoItem[] };
        if (Array.isArray(boardData.items)) {
          setBoards((prev) => ({ ...prev, [sessionID]: boardData.items ?? [] }));
        }
        const filesData = filesRes as {
          files?: readonly ModifiedFile[];
          cwd?: string;
        };
        if (Array.isArray(filesData.files)) {
          setFilesBySession((prev) => ({
            ...prev,
            [sessionID]: {
              files: filesData.files ?? [],
              cwd: filesData.cwd ?? '',
            },
          }));
        }
        const visualData = visualRes as unknown as VisualStateSnapshot;
        if (visualData !== undefined && Array.isArray(visualData.pending)) {
          setVisualBySession((prev) => ({ ...prev, [sessionID]: visualData }));
        }
        const askData = askRes as {
          pending?: {
            readonly requestId: string;
            readonly sessionID: string;
            readonly questions: readonly AskQuestion[];
          } | null;
        };
        if (askData.pending !== undefined && askData.pending !== null) {
          showAskDialog(askData.pending);
        }
        pendingHydration.delete(sessionID);
      } catch {
        hydratedSessions.delete(sessionID);
        pendingHydration.add(sessionID);
      }
    };
    const retryPendingSessions = async (): Promise<void> => {
      const pending = [...pendingHydration];
      await Promise.all(pending.map((sessionID) => hydrateSession(sessionID)));
    };

    let openAskRequestId: string | undefined;
    const showAskDialog = (request: {
      readonly requestId: string;
      readonly sessionID: string;
      readonly questions: readonly AskQuestion[];
    }) => {
      if (openAskRequestId === request.requestId) {
        return;
      }
      openAskRequestId = request.requestId;
      context.ui.dialog.show(
        () => (
          <AskDialog
            theme={context.theme}
            questions={request.questions}
            onFinish={(result) => {
              openAskRequestId = undefined;
              context.ui.dialog.clear();
              void rpc.submitAsk(
                {
                  requestId: request.requestId,
                  answers: result.answers,
                  note: result.note,
                  cancelled: result.cancelled,
                },
                { location: locationForSession(request.sessionID) },
              );
            }}
          />
        ),
        () => {
          if (openAskRequestId === request.requestId) {
            openAskRequestId = undefined;
            void rpc.submitAsk(
              {
                requestId: request.requestId,
                cancelled: true,
              },
              { location: locationForSession(request.sessionID) },
            );
          }
        },
      );
      context.ui.dialog.set(MODAL_DIALOG_OPTIONS);
    };

    let jevLoaded = false;
    let rpcWarningShown = false;
    const reportRpcError = (error: unknown): void => {
      if (rpcWarningShown) {
        return;
      }
      rpcWarningShown = true;
      const detail = error instanceof Error && error.message.length > 0
        ? ` (${error.message})`
        : '';
      context.ui.toast.show({
        message: `Sideroom server RPC not ready yet${detail}`,
        variant: 'warning',
      });
    };
    const loadJevState = async (): Promise<void> => {
      if (jevLoaded) {
        return;
      }
      const state = (await rpc.getJevState(
        {},
        { location: activeLocation() },
      )) as unknown as JevSnapshot;
      if (typeof state?.status === 'string') {
        setJevState(state);
        jevLoaded = true;
      }
    };
    const attachTui = async (): Promise<boolean> => {
      const targets = [...locations.values()];
      if (targets.length === 0) {
        return false;
      }
      let allAttached = true;
      for (const location of targets) {
        try {
          await rpc.tuiAttach({ clientId }, { location });
        } catch (error) {
          allAttached = false;
          reportRpcError(error);
        }
      }
      return allAttached;
    };
    requestHeartbeat = () => {
      void attachTui();
    };
    const stopHeartbeat = startHeartbeat({
      attempt: attachTui,
      intervalMs: TUI_HEARTBEAT_MS,
      onError: reportRpcError,
      onAvailable: async () => {
        rpcWarningShown = false;
        await Promise.all([retryPendingSessions(), loadJevState()]);
      },
    });

    const stopBoard = rpc.events.on('boardUpdated', (event) => {
      const data = event.data as {
        readonly sessionID?: string;
        readonly items?: readonly TodoItem[];
      };
      if (typeof data.sessionID === 'string' && Array.isArray(data.items)) {
        const sid = data.sessionID;
        const items = data.items;
        setBoards((prev) => ({ ...prev, [sid]: items }));
      }
    });

    const stopFiles = rpc.events.on('filesUpdated', (event) => {
      const data = event.data as {
        readonly sessionID?: string;
        readonly files?: readonly ModifiedFile[];
        readonly cwd?: string;
      };
      if (typeof data.sessionID === 'string' && Array.isArray(data.files)) {
        const sid = data.sessionID;
        const files = data.files;
        const cwd = data.cwd ?? '';
        setFilesBySession((prev) => ({ ...prev, [sid]: { files, cwd } }));
      }
    });

    const stopAskRequested = rpc.events.on('askRequested', (event) => {
      const data = event.data as {
        readonly requestId?: string;
        readonly sessionID?: string;
        readonly questions?: readonly AskQuestion[];
      };
      if (
        typeof data.requestId === 'string' &&
        typeof data.sessionID === 'string' &&
        Array.isArray(data.questions)
      ) {
        const current = activeSessionID();
        if (current === undefined || current === data.sessionID) {
          showAskDialog({
            requestId: data.requestId,
            sessionID: data.sessionID,
            questions: data.questions,
          });
        }
      }
    });

    const stopAskResolved = rpc.events.on('askResolved', (event) => {
      const data = event.data as { readonly requestId?: string };
      if (data.requestId !== undefined && openAskRequestId === data.requestId) {
        openAskRequestId = undefined;
        context.ui.dialog.clear();
      }
    });

    const stopJev = rpc.events.on('jevUpdated', (event) => {
      const data = event.data as unknown as JevSnapshot;
      if (typeof data?.status === 'string') {
        setJevState(data);
      }
    });

    const stopVisual = rpc.events.on('visualUpdated', (event) => {
      const data = event.data as unknown as VisualStateSnapshot;
      if (typeof data?.sessionID === 'string' && Array.isArray(data.pending)) {
        setVisualBySession((prev) => ({ ...prev, [data.sessionID]: data }));
      }
    });

    const disposeComposerSlot = context.ui.slot({
      append: 'session.composer.top',
      render: (input) => {
        void hydrateSession(input.sessionID);
        return (
          <ComposerTopWidget
            theme={context.theme}
            files={() => filesBySession()[input.sessionID]?.files ?? []}
            cwd={() => filesBySession()[input.sessionID]?.cwd ?? ''}
            visualPendingCount={() =>
              visualBySession()[input.sessionID]?.pending.length ?? 0
            }
            visualConnected={() =>
              visualBySession()[input.sessionID]?.connected ?? false
            }
          />
        );
      },
    });

    const disposeSidebarBoard = context.ui.slot({
      append: 'sidebar.content',
      render: (input) => {
        void hydrateSession(input.sessionID);
        return (
          <SidebarBoard
            theme={context.theme}
            items={() => boards()[input.sessionID] ?? []}
          />
        );
      },
    });

    const disposeFooterSlot = context.ui.slot({
      append: 'prompt.footer.status',
      render: () => (
        <text fg={context.theme.text.muted}>
          {formatJevFooterLabel(jevState())}
        </text>
      ),
    });

    context.keymap.layer(() => ({
      mode: 'global',
      commands: [
        {
          id: 'sideroom.board.toggle',
          title: 'Toggle Sideroom work board',
          group: 'Sideroom',
          bind: 'f9',
          palette: true,
          run: () => {
            const sid = activeSessionID();
            if (sid === undefined) {
              return;
            }
            if (activeOverlay === 'board') {
              closeOverlay();
              return;
            }
            void hydrateSession(sid);
            showOverlay('board', () => (
              <BoardOverlay
                theme={context.theme}
                items={() => boards()[sid] ?? []}
                onClose={closeOverlay}
              />
            ));
          },
        },
        {
          id: 'sideroom.files.toggle',
          title: 'Toggle Sideroom edited files',
          group: 'Sideroom',
          bind: 'f8',
          palette: true,
          run: () => {
            const sid = activeSessionID();
            if (sid === undefined) {
              return;
            }
            if (activeOverlay === 'files') {
              closeOverlay();
              return;
            }
            void hydrateSession(sid);
            showOverlay('files', () => (
              <FilesOverlay
                theme={context.theme}
                cwd={() => filesBySession()[sid]?.cwd ?? ''}
                files={() => filesBySession()[sid]?.files ?? []}
                onClear={() => {
                  void rpc.clearModifiedFiles(
                    { sessionID: sid },
                    { location: locationForSession(sid) },
                  );
                }}
                onClose={closeOverlay}
              />
            ));
          },
        },
        {
          id: 'sideroom.visual.menu',
          title: 'Sideroom browser context',
          group: 'Sideroom',
          bind: 'f7',
          palette: true,
          run: async () => {
            const sid = activeSessionID();
            if (sid === undefined) {
              return;
            }
            const location = rememberSessionLocation(sid);
            await openVisualMenu(context, {
              getState: async () =>
                (await rpc.getVisualState(
                  { sessionID: sid },
                  { location },
                )) as unknown as VisualStateSnapshot,
              pair: async () =>
                (await rpc.pairVisual(
                  { sessionID: sid },
                  { location },
                )) as unknown as VisualStateSnapshot,
              stop: async () =>
                (await rpc.stopVisual(
                  { sessionID: sid },
                  { location },
                )) as unknown as VisualStateSnapshot,
              clear: async () =>
                (await rpc.clearVisual(
                  { sessionID: sid },
                  { location },
                )) as unknown as VisualStateSnapshot,
              chooseCandidate: async (input) =>
                (await rpc.chooseVisualCandidate(
                  {
                    sessionID: sid,
                    ...input,
                  },
                  { location },
                )) as unknown as {
                  readonly state: VisualStateSnapshot;
                  readonly warning?: string;
                },
              discoverProjects: async () => {
                const res = (await rpc.discoverVisualProjects(
                  {},
                  { location },
                )) as {
                  readonly discovery?: {
                    readonly projects: readonly {
                      readonly path: string;
                      readonly kind?: string;
                    }[];
                  };
                };
                return { projects: res.discovery?.projects ?? [] };
              },
              associateProject: async (input) =>
                (await rpc.associateVisualProject(
                  {
                    sessionID: sid,
                    ...input,
                  },
                  { location },
                )) as unknown as VisualStateSnapshot,
            });
          },
        },
        {
          id: 'sideroom.jev.menu',
          title: 'Sideroom Jev key and status',
          group: 'Sideroom',
          bind: 'f10',
          palette: true,
          run: async () => {
            await openJevMenu(context, {
              getState: async () =>
                (await rpc.getJevState(
                  {},
                  { location: activeLocation() },
                )) as unknown as JevSnapshot,
              setKey: async (apiKey) =>
                (await rpc.setJevKey(
                  { apiKey },
                  { location: activeLocation() },
                )) as unknown as JevSnapshot,
              clearKey: async () =>
                (await rpc.clearJevKey(
                  {},
                  { location: activeLocation() },
                )) as unknown as JevSnapshot,
              retry: async () =>
                (await rpc.retryJev(
                  {},
                  { location: activeLocation() },
                )) as unknown as JevSnapshot,
            });
          },
        },
      ],
    }));

    return async () => {
      stopHeartbeat();
      stopBoard();
      stopFiles();
      stopAskRequested();
      stopAskResolved();
      stopJev();
      stopVisual();
      disposeComposerSlot();
      disposeSidebarBoard();
      disposeFooterSlot();
      await Promise.allSettled(
        [...locations.values()].map((location) =>
          rpc.tuiDetach({ clientId }, { location }),
        ),
      );
    };
  },
});
