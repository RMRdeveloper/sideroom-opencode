import type { Plugin } from '@opencode/plugin';
import type { AddedLine } from '../../shared/added-lines.ts';
import type { SideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  type SideroomSettings,
} from '../../shared/config.ts';
import {
  projectRelativePath,
  resolveFileToolPath,
} from '../../shared/file-path.ts';
import {
  extractMutationOperations,
  isFileMutationTool,
  type MutationOperation,
} from '../../shared/opencode-tools.ts';
import { readFileIfExists } from '../../shared/read-file.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import {
  askJevRequest,
  JEV_FAILURE,
  type JevFailure,
  type JevTransport,
} from './client.ts';
import { buildContextualState } from './context.ts';
import { keyFingerprint } from './key.ts';
import { createJevMetrics, type JevMetrics } from './metrics.ts';
import {
  addedLinesForEdit,
  addedLinesForWrite,
  buildRequestBody,
  findingKey,
  formatJevNotes,
  isReviewablePath,
  type JevNote,
  type JevRequestBody,
} from './model.ts';
import { JevReviewQueue } from './queue.ts';
import {
  buildAskReview,
  buildBoardReview,
  completedItems,
  completionIds,
  createWorkflowEvidence,
  recordFileEvidence,
  resetWorkflowEvidence,
  type WorkflowEvidence,
} from './workflow.ts';

export const JEV_TRANSIENT_FAILURE_LIMIT = 3;
const DRAIN_BUFFER_MS = 500;

export const JEV_STATUS = {
  ready: 'ready',
  noKey: 'noKey',
  quota: 'quota',
  auth: 'auth',
  rateLimited: 'rateLimited',
  unavailable: 'unavailable',
} as const;

export type JevStatus = (typeof JEV_STATUS)[keyof typeof JEV_STATUS];

interface PendingMutation {
  readonly kind: string;
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly lines: readonly AddedLine[];
}

export interface JevSessionState {
  readonly queue: JevReviewQueue;
  readonly evidence: WorkflowEvidence;
  readonly pending: Map<string, readonly PendingMutation[]>;
  readonly notedThisTurn: Set<string>;
  readonly reviewedThisTurn: Set<string>;
  bufferedNotes: JevNote[];
  turn: number;
}

export interface JevGlobalState {
  halted: JevStatus | undefined;
  transientFailures: number;
  rateLimitedThisTurn: boolean;
  lastModel: string | undefined;
  lastKeyFingerprint: string | undefined;
  calls: number;
  readonly metrics: JevMetrics;
}

export interface JevGuardDependencies {
  readonly apiKey: () => string | undefined;
  readonly transport: JevTransport;
  readonly report: () => void;
  readonly loadSettings?: () => SideroomSettings;
}

export function createJevGlobalState(): JevGlobalState {
  return {
    halted: undefined,
    transientFailures: 0,
    rateLimitedThisTurn: false,
    lastModel: undefined,
    lastKeyFingerprint: undefined,
    calls: 0,
    metrics: createJevMetrics(),
  };
}

export function resetJevGlobal(state: JevGlobalState): void {
  state.halted = undefined;
  state.transientFailures = 0;
  state.rateLimitedThisTurn = false;
}

export function syncKeyFingerprint(
  state: JevGlobalState,
  apiKey: string | undefined,
): void {
  if (apiKey === undefined) {
    state.lastKeyFingerprint = undefined;
    return;
  }
  const fingerprint = keyFingerprint(apiKey);
  if (
    state.lastKeyFingerprint !== undefined &&
    state.lastKeyFingerprint !== fingerprint &&
    state.halted === JEV_STATUS.auth
  ) {
    state.halted = undefined;
    state.transientFailures = 0;
  }
  state.lastKeyFingerprint = fingerprint;
}

export function guardStatus(state: JevGlobalState): JevStatus {
  if (state.halted !== undefined) {
    return state.halted;
  }
  if (state.rateLimitedThisTurn) {
    return JEV_STATUS.rateLimited;
  }
  return state.transientFailures > 0
    ? JEV_STATUS.unavailable
    : JEV_STATUS.ready;
}

export function shouldCallJev(state: JevGlobalState): boolean {
  return (
    state.halted === undefined &&
    !state.rateLimitedThisTurn &&
    state.transientFailures < JEV_TRANSIENT_FAILURE_LIMIT
  );
}

export async function registerJevGuard(
  ctx: Plugin.Context,
  bus: SideroomBus,
  globalState: JevGlobalState,
  dependencies: JevGuardDependencies,
): Promise<{ readonly cancelAll: () => void }> {
  const readSettings =
    dependencies.loadSettings ?? (() => DEFAULT_SIDEROOM_SETTINGS);
  const sessions = createSessionRegistry<JevSessionState>(() => ({
    queue: new JevReviewQueue(() => readSettings().jev.concurrency),
    evidence: createWorkflowEvidence(),
    pending: new Map(),
    notedThisTurn: new Set(),
    reviewedThisTurn: new Set(),
    bufferedNotes: [],
    turn: 0,
  }));

  bus.registerSettleWaiter(async (sessionID) => {
    if (!sessions.has(sessionID)) {
      return;
    }
    const session = sessions.get(sessionID);
    await session.queue.drain(readSettings().jev.timeoutMs + DRAIN_BUFFER_MS);
  });

  bus.registerJevChannel({
    hasPendingNotes(sessionID) {
      if (!sessions.has(sessionID)) {
        return false;
      }
      return (
        selectDeliverableNotes(
          sessions.get(sessionID),
          globalState,
          readSettings(),
        ).length > 0
      );
    },
    hasReviewedFiles(sessionID, files, cwd) {
      if (!sessions.has(sessionID)) {
        return false;
      }
      return allReviewableFilesReviewed(sessions.get(sessionID), files, cwd);
    },
    pullNotes(sessionID) {
      if (!sessions.has(sessionID)) {
        return undefined;
      }
      const session = sessions.get(sessionID);
      const selected = selectDeliverableNotes(
        session,
        globalState,
        readSettings(),
      );
      session.bufferedNotes = [];
      if (selected.length === 0) {
        return undefined;
      }
      return {
        text: formatJevNotes(selected),
        confirmDelivered: () => {
          for (const note of selected) {
            session.notedThisTurn.add(findingKey(note.path, note.ruleId));
          }
          const codeNotes = selected.filter(
            (note) => note.path !== 'sideroom_todo',
          );
          if (codeNotes.length > 0) {
            globalState.metrics.delivered(codeNotes, session.turn);
          }
        },
      };
    },
  });

  await ctx.session.hook('prompt', (event) => {
    const session = sessions.get(event.sessionID);
    session.queue.cancel();
    resetWorkflowEvidence(session.evidence);
    session.notedThisTurn.clear();
    session.reviewedThisTurn.clear();
    session.bufferedNotes = [];
    session.turn += 1;
    globalState.rateLimitedThisTurn = false;
    globalState.metrics.settle(session.turn);
  });

  await ctx.tool.hook('execute.before', (event) => {
    const apiKey = dependencies.apiKey();
    syncKeyFingerprint(globalState, apiKey);
    if (apiKey === undefined || !isFileMutationTool(event.tool)) {
      return;
    }
    const operations = extractMutationOperations(event.tool, event.input);
    const mutations: PendingMutation[] = [];
    for (const operation of operations) {
      const extracted = extractPendingMutation(
        operation,
        ctx.location.directory,
      );
      if (extracted !== undefined && isReviewablePath(extracted.relativePath)) {
        mutations.push(extracted);
      }
    }
    if (mutations.length > 0) {
      sessions.get(event.sessionID).pending.set(event.id, mutations);
    }
  });

  await ctx.tool.hook('execute.after', (event) => {
    const session = sessions.get(event.sessionID);
    const pendingMutations = session.pending.get(event.id);
    session.pending.delete(event.id);

    if (event.status === 'completed' && pendingMutations !== undefined) {
      for (const pending of pendingMutations) {
        session.queue.invalidate(pending.relativePath);
        session.queue.invalidate('sideroom_todo');
        session.reviewedThisTurn.delete(pending.relativePath);
        clearBufferedNotesForPath(session, pending.relativePath);
        clearBufferedNotesForPath(session, 'sideroom_todo');
        globalState.metrics.mutation(pending.relativePath, session.turn);
      }
    }

    const apiKey = dependencies.apiKey();
    syncKeyFingerprint(globalState, apiKey);
    if (
      event.status !== 'completed' ||
      apiKey === undefined ||
      !shouldCallJev(globalState)
    ) {
      return;
    }

    const settings = readSettings();

    if (event.tool === 'sideroom_ask') {
      const metadata = event.result.metadata;
      if (
        !settings.jev.reviewQuestions ||
        metadata === undefined ||
        metadata.cancelled !== false
      ) {
        return;
      }
      const body = buildAskReview(event.input, settings.jev.model);
      if (body !== undefined) {
        scheduleRequest({
          session,
          globalState,
          apiKey,
          subject: 'sideroom_ask',
          requestBody: body,
          isCodeReview: false,
          sourcePaths: [],
          settings,
          transport: dependencies.transport,
          report: dependencies.report,
        });
      }
      return;
    }

    if (event.tool === 'sideroom_todo') {
      const items = completedItems(event.result.metadata);
      if (items === undefined) {
        return;
      }
      const body = buildBoardReview({
        items,
        evidence: session.evidence,
        changedIds: completionIds(event.input),
        model: settings.jev.model,
      });
      if (body !== undefined) {
        scheduleRequest({
          session,
          globalState,
          apiKey,
          subject: 'sideroom_todo',
          requestBody: body,
          isCodeReview: false,
          sourcePaths: [...session.evidence.files.keys()],
          settings,
          transport: dependencies.transport,
          report: dependencies.report,
        });
      }
      return;
    }

    if (pendingMutations === undefined) {
      return;
    }

    for (const pending of pendingMutations) {
      const subject = pending.relativePath;
      session.evidence.files.delete(subject);
      if (pending.lines.length === 0) {
        session.evidence.partial = true;
        continue;
      }
      const body = readFileIfExists(pending.absolutePath);
      if (body === undefined) {
        session.evidence.partial = true;
        continue;
      }
      const fileState = buildContextualState(
        ctx.location.directory,
        subject,
        body,
        pending.kind,
        pending.lines,
        {
          model: settings.jev.model,
          maxRelatedFiles: settings.jev.maxRelatedFiles,
          scanForConsumers: settings.jev.scanForConsumers,
        },
      );
      if (fileState === undefined) {
        session.evidence.partial = true;
        continue;
      }
      recordFileEvidence(session.evidence, fileState);
      const requestBody = buildRequestBody(fileState, settings.jev.model);
      scheduleRequest({
        session,
        globalState,
        apiKey,
        subject,
        requestBody,
        isCodeReview: true,
        sourcePaths: [subject],
        settings,
        transport: dependencies.transport,
        report: dependencies.report,
      });
    }
  });

  return {
    cancelAll() {
      for (const [, session] of sessions.entries()) {
        session.queue.cancel();
      }
    },
  };
}

function scheduleRequest({
  session,
  globalState,
  apiKey,
  subject,
  requestBody,
  isCodeReview,
  sourcePaths,
  settings,
  transport,
  report,
}: {
  readonly session: JevSessionState;
  readonly globalState: JevGlobalState;
  readonly apiKey: string;
  readonly subject: string;
  readonly requestBody: JevRequestBody;
  readonly isCodeReview: boolean;
  readonly sourcePaths: readonly string[];
  readonly settings: SideroomSettings;
  readonly transport: JevTransport;
  readonly report: () => void;
}): void {
  session.queue.enqueue({
    key: subject,
    dependencies: sourcePaths,
    run: async (signal) => {
      if (!shouldCallJev(globalState) || signal.aborted) {
        return;
      }
      globalState.calls += 1;
      report();
      const attempt = await askJevRequest({
        transport,
        apiKey,
        requestBody,
        signal,
        cutoff: settings.jev.cutoff,
        gate: settings.jev.gate,
      });
      if (signal.aborted) {
        return;
      }
      if (attempt.failure !== undefined) {
        recordFailure(globalState, attempt.failure);
        report();
        return;
      }
      globalState.transientFailures = 0;
      if (attempt.model !== undefined) {
        globalState.lastModel = attempt.model;
      }
      if (isCodeReview) {
        for (const sourcePath of sourcePaths) {
          session.reviewedThisTurn.add(sourcePath);
        }
      }
      const findings = attempt.findings ?? [];
      for (const finding of findings) {
        const key = findingKey(subject, finding.ruleId);
        if (session.notedThisTurn.has(key)) {
          continue;
        }
        session.bufferedNotes.push({
          path: subject,
          ruleId: finding.ruleId,
          probability: finding.probability,
          model: attempt.model,
          dependencies: sourcePaths,
        });
      }
      report();
    },
  });
}

function selectDeliverableNotes(
  session: JevSessionState,
  globalState: JevGlobalState,
  settings: SideroomSettings,
): readonly JevNote[] {
  const muted = settings.jev.calibrate
    ? globalState.metrics.muted()
    : new Set<string>();
  const filtered = session.bufferedNotes.filter((note) => {
    if (muted.has(note.ruleId)) {
      return false;
    }
    return !session.notedThisTurn.has(findingKey(note.path, note.ruleId));
  });
  filtered.sort((left, right) => right.probability - left.probability);
  const limit = settings.jev.maxNotes;
  return limit > 0 ? filtered.slice(0, limit) : [];
}

function allReviewableFilesReviewed(
  session: JevSessionState,
  files: readonly string[],
  cwd: string,
): boolean {
  const reviewable: string[] = [];
  for (const file of files) {
    const absolute = resolveFileToolPath(cwd, file);
    if (absolute === undefined) {
      continue;
    }
    const relativePath = projectRelativePath(cwd, absolute);
    if (relativePath !== undefined && isReviewablePath(relativePath)) {
      reviewable.push(relativePath);
    }
  }
  if (reviewable.length === 0) {
    return false;
  }
  return reviewable.every((relativePath) =>
    session.reviewedThisTurn.has(relativePath),
  );
}

function recordFailure(state: JevGlobalState, failure: JevFailure): void {
  if (failure === JEV_FAILURE.quota) {
    state.halted = JEV_STATUS.quota;
    return;
  }
  if (failure === JEV_FAILURE.auth) {
    state.halted = JEV_STATUS.auth;
    return;
  }
  if (failure === JEV_FAILURE.rateLimited) {
    state.rateLimitedThisTurn = true;
    return;
  }
  if (failure === JEV_FAILURE.cancelled) {
    return;
  }
  state.transientFailures += 1;
}

function clearBufferedNotesForPath(
  session: JevSessionState,
  targetPath: string,
): void {
  session.bufferedNotes = session.bufferedNotes.filter(
    (note) => note.path !== targetPath,
  );
}

function extractPendingMutation(
  operation: MutationOperation,
  cwd: string,
): PendingMutation | undefined {
  if (operation.kind === 'delete') {
    return undefined;
  }
  const absolutePath = resolveFileToolPath(cwd, operation.path);
  if (absolutePath === undefined) {
    return undefined;
  }
  const relativePath = projectRelativePath(cwd, absolutePath);
  if (relativePath === undefined) {
    return undefined;
  }
  if (operation.kind === 'write') {
    const previous = readFileIfExists(absolutePath);
    return {
      kind: 'write',
      absolutePath,
      relativePath,
      lines: addedLinesForWrite(previous, operation.content),
    };
  }
  if (operation.kind === 'edit') {
    return {
      kind: 'edit',
      absolutePath,
      relativePath,
      lines: addedLinesForEdit(operation.edits),
    };
  }
  return {
    kind: 'edit',
    absolutePath,
    relativePath,
    lines: operation.addedLines
      .filter((line) => line.trim().length > 0)
      .map((text, index) => ({ line: index + 1, text })),
  };
}
