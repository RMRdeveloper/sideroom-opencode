import { readFileSync } from 'node:fs';
import type { Plugin } from '@opencode/plugin';
import { addedLinesMissingFrom } from '../../shared/added-lines.ts';
import type { OpenRuleNotes, RulesStatus, SideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  type ReviewSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import { resolveFileToolPath } from '../../shared/file-path.ts';
import {
  extractMutationOperations,
  isFileMutationTool,
  type MutationOperation,
} from '../../shared/opencode-tools.ts';
import { isMissingFile } from '../../shared/read-file.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { isSourcePath, isTestPath } from '../../shared/source-path.ts';
import { registerTurnStart } from '../../shared/turn-lifecycle.ts';
import { hasTestSetup } from './test-setup.ts';

export const REVIEW_STEER =
  'Finish any remaining requested implementation before reviewing. Then review the changes this run introduced against the loaded Sideroom language guide: fix only demonstrated violations caused by those changes, keep every requested requirement and the existing behavior, and do not drop required error handling, compatibility or tests to satisfy KISS or YAGNI. Apply rule 20, Decomposition by intent: names and contracts separate orchestration from coherent implementation details, even with one caller. Do not split code just to shorten it, and do not separate tightly coupled steps into shared mutable state, excessive parameters, or functions that must be read together. Do not refactor unrelated code. Reuse the checks that already passed in this user turn after the latest file change, and run only the missing, failed or out-of-date formatter, linter, type checks and tests; any further file change makes earlier checks stale. If the guide is no longer in context, re-read it in full first.';

export const WORKFLOW_REVIEW_STEER =
  'Check the semantic notes below against the visible evidence and against the questionnaire or task contract. Fix only a demonstrated ambiguity or contradiction, and respect the answers the user already gave; ask again only when you cannot continue without clarifying. Missing evidence is not proof that the work is unfinished. Do not create unrelated implementation work. Run project checks only if the code changed.';

export const REVIEW_NOTES_STEER =
  'More semantic notes arrived after the review. Check each one against the loaded Sideroom language guide, fix only demonstrated violations introduced by this run, keep required behavior, and do not refactor unrelated code. Reuse the checks that remain valid, and run only the missing, failed or out-of-date ones after a corrective edit.';

export interface ReviewState {
  mutated: boolean;
  mutatedCode: boolean;
  mutatedSinceReview: boolean;
  mutatedCodeSinceReview: boolean;
  mutatedTest: boolean;
  addedSourceLines: number;
  steeredThisTurn: boolean;
  notesSteeredThisTurn: boolean;
  reviewPasses: number;
  readonly changedFiles: Set<string>;
  readonly sourceFiles: Set<string>;
  notes: string[];
}

export interface ReviewSignals {
  readonly hasActionableRuleIssues: boolean;
  readonly hasJevNotes: boolean;
  readonly missingTestsForNonTrivialSource: boolean;
  readonly largeDiffWithoutJev: boolean;
}

export interface ReviewGuardOptions {
  readonly loadSettings?: () => SideroomSettings;
  readonly hasTestSetup?: (cwd: string) => boolean;
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly isSubagent?: (sessionID: string) => Promise<boolean>;
}

export function createReviewState(): ReviewState {
  return {
    mutated: false,
    mutatedCode: false,
    mutatedSinceReview: false,
    mutatedCodeSinceReview: false,
    mutatedTest: false,
    addedSourceLines: 0,
    steeredThisTurn: false,
    notesSteeredThisTurn: false,
    reviewPasses: 0,
    changedFiles: new Set(),
    sourceFiles: new Set(),
    notes: [],
  };
}

export function resetReviewTurn(state: ReviewState): void {
  state.mutated = false;
  state.mutatedCode = false;
  state.mutatedSinceReview = false;
  state.mutatedCodeSinceReview = false;
  state.mutatedTest = false;
  state.addedSourceLines = 0;
  state.steeredThisTurn = false;
  state.notesSteeredThisTurn = false;
  state.reviewPasses = 0;
  state.changedFiles.clear();
  state.sourceFiles.clear();
  state.notes = [];
}

export function pendingReviewSteer(
  state: ReviewState,
  maxPasses: number = DEFAULT_SIDEROOM_SETTINGS.review.maxPasses,
  extraNotes: readonly string[] = [],
): string | undefined {
  const allNotes = [...state.notes, ...extraNotes];
  const hasNotes = allNotes.length > 0;

  if (!state.steeredThisTurn && (state.mutatedCode || hasNotes)) {
    return withNotes(
      state.mutatedCode ? REVIEW_STEER : WORKFLOW_REVIEW_STEER,
      allNotes,
    );
  }
  if (state.mutatedCodeSinceReview && state.reviewPasses < maxPasses) {
    return withNotes(REVIEW_STEER, allNotes);
  }
  if (state.steeredThisTurn && !state.notesSteeredThisTurn && hasNotes) {
    return withNotes(
      state.mutatedCode ? REVIEW_NOTES_STEER : WORKFLOW_REVIEW_STEER,
      allNotes,
    );
  }
  return undefined;
}

export function clearPendingReview(state: ReviewState): void {
  if (!state.steeredThisTurn) {
    state.mutated = false;
    state.mutatedCode = false;
  }
  state.mutatedSinceReview = false;
  state.mutatedCodeSinceReview = false;
  state.mutatedTest = false;
  state.addedSourceLines = 0;
  state.changedFiles.clear();
  state.sourceFiles.clear();
  state.notes = [];
}

export function markReviewSteered(
  state: ReviewState,
  { countPass = true }: { readonly countPass?: boolean } = {},
): void {
  if (state.steeredThisTurn && !state.mutatedSinceReview) {
    state.notesSteeredThisTurn = true;
  }
  if (countPass) {
    state.reviewPasses += 1;
  }
  state.steeredThisTurn = true;
  state.mutatedSinceReview = false;
  state.mutatedCodeSinceReview = false;
  state.mutatedTest = false;
  state.addedSourceLines = 0;
  state.changedFiles.clear();
  state.sourceFiles.clear();
  state.notes = [];
}

export function collectReviewSignals({
  state,
  hasTests = false,
  rulesStatus,
  hasJevNotes,
  semanticReviewed = false,
  settings,
}: {
  readonly state: ReviewState;
  readonly hasTests?: boolean;
  readonly rulesStatus: RulesStatus | undefined;
  readonly hasJevNotes: boolean;
  readonly semanticReviewed?: boolean;
  readonly settings: ReviewSettings;
}): ReviewSignals {
  const hasActionableRuleIssues =
    (rulesStatus?.degradedRules.length ?? 0) > 0 ||
    (rulesStatus?.openNotes.length ?? 0) > 0;
  const missingTestsForNonTrivialSource =
    settings.nonTrivialSourceLines > 0 &&
    state.sourceFiles.size > 0 &&
    !state.mutatedTest &&
    state.addedSourceLines >= settings.nonTrivialSourceLines &&
    hasTests;
  const exceedsFileLimit =
    settings.unreviewedDiffFiles > 0 &&
    state.sourceFiles.size >= settings.unreviewedDiffFiles;
  const exceedsLineLimit =
    settings.unreviewedDiffLines > 0 &&
    state.addedSourceLines >= settings.unreviewedDiffLines;
  const largeDiffWithoutJev =
    !hasJevNotes &&
    !semanticReviewed &&
    (exceedsFileLimit || exceedsLineLimit);

  return {
    hasActionableRuleIssues,
    hasJevNotes,
    missingTestsForNonTrivialSource,
    largeDiffWithoutJev,
  };
}

export function shouldFireCodeReview(
  signals: ReviewSignals,
  settings: ReviewSettings,
): boolean {
  if (!settings.skipWhenVerified) {
    return true;
  }
  return (
    signals.hasActionableRuleIssues ||
    signals.hasJevNotes ||
    signals.missingTestsForNonTrivialSource ||
    signals.largeDiffWithoutJev
  );
}

interface PendingMutationSummary {
  readonly path: string;
  readonly addedLines: number;
  readonly identical: boolean;
}

export async function registerReviewGuard(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: ReviewGuardOptions = {},
): Promise<void> {
  const readSettings =
    options.loadSettings ?? (() => DEFAULT_SIDEROOM_SETTINGS);
  const detectTestSetup = options.hasTestSetup ?? hasTestSetup;
  const sessions = createSessionRegistry(createReviewState);
  const pendingMutations = new Map<
    string,
    {
      readonly sessionID: string;
      readonly summaries: readonly PendingMutationSummary[];
    }
  >();

  const clearSessionPendingMutations = (sessionID: string): void => {
    for (const [callID, entry] of pendingMutations) {
      if (entry.sessionID === sessionID) {
        pendingMutations.delete(callID);
      }
    }
  };

  await registerTurnStart(ctx, options, (sessionID) => {
    clearSessionPendingMutations(sessionID);
    resetReviewTurn(sessions.get(sessionID));
  });

  const resetEventTurn = (event: {
    readonly sessionID: string | undefined;
  }): void => {
    if (event.sessionID === undefined) {
      return;
    }
    clearSessionPendingMutations(event.sessionID);
    resetReviewTurn(sessions.get(event.sessionID));
  };
  options.sessionEvents?.on('session.revert.staged', resetEventTurn);
  options.sessionEvents?.on('session.revert.committed', resetEventTurn);
  options.sessionEvents?.on('session.revert.cleared', resetEventTurn);
  options.sessionEvents?.on('session.deleted', (event) => {
    if (event.sessionID === undefined) {
      return;
    }
    clearSessionPendingMutations(event.sessionID);
    sessions.delete(event.sessionID);
  });

  await ctx.tool.hook('execute.before', (event) => {
    if (!isFileMutationTool(event.tool)) {
      return;
    }
    const operations = extractMutationOperations(event.tool, event.input);
    if (operations.length === 0) {
      return;
    }
    const summaries = operations.map((operation) =>
      summarizeOperation(operation, ctx.location.directory),
    );
    pendingMutations.set(event.id, {
      sessionID: event.sessionID,
      summaries,
    });
  });

  await ctx.tool.hook('execute.after', (event) => {
    const entry = pendingMutations.get(event.id);
    pendingMutations.delete(event.id);
    if (event.status !== 'completed' || !isFileMutationTool(event.tool)) {
      return;
    }
    const state = sessions.get(event.sessionID);
    if (entry === undefined) {
      return;
    }
    for (const summary of entry.summaries) {
      if (summary.identical) {
        continue;
      }
      recordMutation(state, summary.path, summary.addedLines);
    }
  });

  await ctx.session.hook('experimental.idle', async (event) => {
    const settings = readSettings();
    const subagent =
      options.isSubagent !== undefined
      && (await options.isSubagent(event.sessionID));
    if (subagent && settings.review.subagents === 'off') {
      return;
    }
    const maxPasses =
      subagent && settings.review.subagents === 'once'
        ? Math.min(1, settings.review.maxPasses)
        : settings.review.maxPasses;
    const ownBackground = event.background.some(
      (job) => job.sessionID === event.sessionID,
    );
    if (ownBackground) {
      return;
    }

    await bus.waitForSettle(event.sessionID);

    const state = sessions.get(event.sessionID);
    const busNotes = bus.pullReviewNotes(event.sessionID);
    if (busNotes.length > 0) {
      state.notes.push(...busNotes);
    }

    const jevBatch = bus.pullJevNotes(event.sessionID);
    const jevNotes =
      jevBatch?.text !== undefined && jevBatch.text.length > 0
        ? [jevBatch.text]
        : [];
    const cwd = ctx.location.directory;
    const hasTests = detectTestSetup(cwd);
    const rulesStatus = bus.readRulesStatus(event.sessionID);
    const semanticReviewed = bus.hasJevReviewedFiles(
      event.sessionID,
      [...state.sourceFiles],
      cwd,
    );
    const signals = collectReviewSignals({
      state,
      hasTests,
      rulesStatus,
      hasJevNotes: state.notes.length > 0 || jevNotes.length > 0,
      semanticReviewed,
      settings: settings.review,
    });
    const decision = reviewDecision({
      state,
      settings,
      notes: jevNotes,
      signals,
      maxPasses,
    });
    if (decision.kind === 'skip') {
      clearPendingReview(state);
      return;
    }
    if (decision.kind === 'none') {
      return;
    }

    const details = decision.isCodeReview
      ? formatReviewDetails({
        files: [...state.changedFiles],
        rulesStatus,
        signals,
      })
      : '';

    markReviewSteered(state, { countPass: decision.isCodeReview });
    jevBatch?.confirmDelivered();

    await ctx.session.synthetic({
      sessionID: event.sessionID,
      text: `${decision.steer}${details}`,
      delivery: 'steer',
      resume: true,
    });
  });
}

type ReviewDecisionResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'skip' }
  | {
    readonly kind: 'steer';
    readonly steer: string;
    readonly isCodeReview: boolean;
  };

function reviewDecision({
  state,
  settings,
  notes,
  signals,
  maxPasses,
}: {
  readonly state: ReviewState;
  readonly settings: SideroomSettings;
  readonly notes: readonly string[];
  readonly signals: ReviewSignals;
  readonly maxPasses: number;
}): ReviewDecisionResult {
  const steer = pendingReviewSteer(state, maxPasses, notes);
  if (steer === undefined) {
    return { kind: 'none' };
  }
  const isCodeReview = state.steeredThisTurn
    ? state.mutatedCodeSinceReview
    : state.mutatedCode;
  if (!isCodeReview) {
    return { kind: 'steer', steer, isCodeReview };
  }
  if (!shouldFireCodeReview(signals, settings.review)) {
    return { kind: 'skip' };
  }
  return { kind: 'steer', steer, isCodeReview };
}

function summarizeOperation(
  operation: MutationOperation,
  cwd: string,
): PendingMutationSummary {
  if (operation.kind === 'delete') {
    return { path: operation.path, addedLines: 0, identical: false };
  }
  if (operation.kind === 'write') {
    const previous = readExisting(cwd, operation.path);
    return {
      path: operation.path,
      addedLines: addedLinesMissingFrom(previous, operation.content).length,
      identical: previous === operation.content,
    };
  }
  if (operation.kind === 'edit') {
    let added = 0;
    for (const edit of operation.edits) {
      added += addedLinesMissingFrom(edit.oldText, edit.newText).length;
    }
    return { path: operation.path, addedLines: added, identical: false };
  }
  return {
    path: operation.path,
    addedLines: operation.addedLines.filter((line) => line.trim().length > 0)
      .length,
    identical: false,
  };
}

function recordMutation(
  state: ReviewState,
  path: string,
  addedLines: number,
): void {
  state.mutated = true;
  state.mutatedSinceReview = true;
  if (path.trim().length > 0) {
    state.changedFiles.add(path);
  }
  if (isTestPath(path)) {
    state.mutatedCode = true;
    state.mutatedCodeSinceReview = true;
    state.mutatedTest = true;
    return;
  }
  if (!isSourcePath(path)) {
    return;
  }
  state.mutatedCode = true;
  state.mutatedCodeSinceReview = true;
  state.sourceFiles.add(path);
  state.addedSourceLines += addedLines;
}

function readExisting(cwd: string, path: string): string | undefined {
  const absolute = resolveFileToolPath(cwd, path);
  if (absolute === undefined) {
    return undefined;
  }
  try {
    return readFileSync(absolute, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw error;
  }
}

function withNotes(lead: string, notes: readonly string[]): string {
  return [lead, ...notes].join('\n\n');
}

function formatReviewDetails({
  files,
  rulesStatus,
  signals,
}: {
  readonly files: readonly string[];
  readonly rulesStatus: RulesStatus | undefined;
  readonly signals: ReviewSignals;
}): string {
  return `${formatFilesBlock(files)}${formatOpenNotesBlock(rulesStatus?.openNotes)}${formatDegradedBlock(rulesStatus?.degradedRules)}${formatMissingTestsBlock(signals)}${formatLargeDiffBlock(signals)}`;
}

function formatMissingTestsBlock(signals: ReviewSignals): string {
  if (!signals.missingTestsForNonTrivialSource) {
    return '';
  }
  return '\n\nThis run added a non-trivial amount of source code and changed no test file. Check whether the existing tests cover the new behavior, and add or update a test where they do not.';
}

function formatLargeDiffBlock(signals: ReviewSignals): string {
  if (!signals.largeDiffWithoutJev) {
    return '';
  }
  return '\n\nThis run changed several source files or many lines without a semantic review. Focus on contracts, error handling and decomposition by intent (rule 20), and do not restructure code that this run did not change.';
}

function formatFilesBlock(files: readonly string[]): string {
  if (files.length === 0) {
    return '';
  }
  const unique = [...new Set(files)].sort();
  return `\n\nChanged files this turn: ${unique.map((file) => `\`${file}\``).join(', ')}.`;
}

function formatOpenNotesBlock(
  openNotes: readonly OpenRuleNotes[] | undefined,
): string {
  if (openNotes === undefined || openNotes.length === 0) {
    return '';
  }
  const lines = [...openNotes]
    .sort((left, right) =>
      left.target < right.target ? -1 : left.target > right.target ? 1 : 0,
    )
    .map(
      (entry) =>
        `- \`${entry.target}\`: ${[...new Set(entry.rules)].join(', ')}`,
    );
  return `\n\nUnresolved mechanical notes this turn (verify or fix):\n${lines.join('\n')}`;
}

function formatDegradedBlock(
  degradedRules: readonly string[] | undefined,
): string {
  if (degradedRules === undefined || degradedRules.length === 0) {
    return '';
  }
  return `\n\nRules degraded by circuit breaker this turn (re-check manually): ${degradedRules.join(', ')}.`;
}
