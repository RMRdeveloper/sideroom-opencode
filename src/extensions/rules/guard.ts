import type { Plugin } from '@opencode/plugin';
import {
  type AddedLine,
  addedLinesWithPositions,
} from '../../shared/added-lines.ts';
import type { OpenRuleNotes, RulesStatus, SideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  loadSideroomSettings,
  sideroomConfigPath,
  type RulesSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import { resolveFileToolPath } from '../../shared/file-path.ts';
import { languageForPath } from '../../shared/language.ts';
import {
  appendTextToToolResult,
  applyPatchHunks,
  extractMutationOperations,
  isFileMutationTool,
  type MutationOperation,
} from '../../shared/opencode-tools.ts';
import { resolveSideroomConfigDir } from '../../shared/paths.ts';
import { readFileIfExists } from '../../shared/read-file.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { isTestPath } from '../../shared/source-path.ts';
import { registerTurnStart } from '../../shared/turn-lifecycle.ts';
import {
  ALL_RULE_IDS,
  RULE_LABEL,
  type RuleId,
  type RuleSeverity,
  SEVERITY,
} from './catalog.ts';
import { evaluateContextualChange } from './checks.ts';
import {
  formatBlockReason,
  formatWarnings,
  type RuleViolation,
} from './model.ts';

interface RuleBreakerCounter {
  blocks: number;
  clean: number;
}

interface PendingWarningEntry {
  readonly path: string;
  readonly violations: readonly RuleViolation[];
  readonly degradedRules: readonly RuleId[];
  readonly note: string | undefined;
}

export interface RulesState {
  readonly breakers: Map<RuleId, RuleBreakerCounter>;
  readonly degradedRules: Set<RuleId>;
  readonly openNotes: Map<string, Set<RuleId>>;
  readonly pendingWarnings: Map<string, PendingWarningEntry[]>;
  readonly pendingPaths: Map<string, string[]>;
}

export function createRulesState(): RulesState {
  return {
    breakers: new Map(),
    degradedRules: new Set(),
    openNotes: new Map(),
    pendingWarnings: new Map(),
    pendingPaths: new Map(),
  };
}

export function resetRulesState(state: RulesState): void {
  state.breakers.clear();
  state.degradedRules.clear();
  state.openNotes.clear();
  state.pendingWarnings.clear();
  state.pendingPaths.clear();
}

export function rulesStatusSnapshot(state: RulesState): RulesStatus {
  const openNotes: OpenRuleNotes[] = [];
  for (const [target, rules] of state.openNotes) {
    if (rules.size > 0) {
      openNotes.push({
        target,
        rules: [...rules].map((id) => RULE_LABEL[id]),
      });
    }
  }
  return {
    degradedRules: [...state.degradedRules].map((id) => RULE_LABEL[id]),
    openNotes,
  };
}

export interface RulesDecision {
  readonly blocking: readonly RuleViolation[];
  readonly warnings: readonly RuleViolation[];
  readonly degradedRules: readonly RuleId[];
  readonly note: string | undefined;
}

export function decideRules(
  state: RulesState,
  violations: readonly RuleViolation[],
  settings: RulesSettings = DEFAULT_SIDEROOM_SETTINGS.rules,
): RulesDecision {
  const blocking: RuleViolation[] = [];
  const warnings: RuleViolation[] = [];
  const degradedRules = new Set<RuleId>();

  for (const item of violations) {
    const severity = severityFor(settings, item.ruleId);
    if (severity === undefined) {
      continue;
    }
    const violation: RuleViolation = { ...item, severity };
    if (severity === SEVERITY.block) {
      if (isDegraded(state, item.ruleId, settings.degradeAfter)) {
        warnings.push(violation);
        degradedRules.add(item.ruleId);
      } else {
        blocking.push(violation);
      }
      continue;
    }
    warnings.push(violation);
  }

  return {
    blocking,
    warnings,
    degradedRules: [...degradedRules],
    note: undefined,
  };
}

function severityFor(
  settings: RulesSettings,
  ruleId: RuleId,
): RuleSeverity | undefined {
  if (settings.blocking.includes(ruleId)) {
    return SEVERITY.block;
  }
  if (settings.notes.includes(ruleId)) {
    return SEVERITY.warn;
  }
  if (settings.hints.includes(ruleId)) {
    return SEVERITY.hint;
  }
  return undefined;
}

export interface RulesGuardOptions {
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly loadSettings?: () => SideroomSettings;
}

export async function registerRulesGuard(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: RulesGuardOptions = {},
): Promise<void> {
  const configPath = sideroomConfigPath(resolveSideroomConfigDir());
  const readSettings =
    options.loadSettings ?? (() => loadSideroomSettings(configPath, ctx.options));
  const sessions = createSessionRegistry(createRulesState);

  bus.registerRulesStatusProvider((sessionID) =>
    rulesStatusSnapshot(sessions.get(sessionID)),
  );

  await registerTurnStart(ctx, options, (sessionID) => {
    resetRulesState(sessions.get(sessionID));
  });

  const resetSession = (event: {
    readonly sessionID: string | undefined;
  }): void => {
    if (event.sessionID === undefined) {
      return;
    }
    resetRulesState(sessions.get(event.sessionID));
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

  await ctx.tool.hook('execute.before', (event) => {
    if (!isFileMutationTool(event.tool)) {
      return;
    }
    const operations = extractMutationOperations(event.tool, event.input);
    if (operations.length === 0) {
      return;
    }
    const state = sessions.get(event.sessionID);
    const cwd = ctx.location.directory;
    const rulesSettings = readSettings().rules;
    const callWarnings: PendingWarningEntry[] = [];
    const callPaths: string[] = [];
    const blockedReasons: string[] = [];
    const hitRules = new Set<RuleId>();
    const blockingRules = new Set<RuleId>();
    let checkedProposal = false;

    for (const operation of operations) {
      const proposal = toProposedChange(operation, cwd);
      if (proposal === undefined) {
        continue;
      }
      checkedProposal = true;
      const violations =
        proposal.source === undefined
          ? []
          : evaluateContextualChange(
            proposal.language,
            proposal.source,
            proposal.lines,
            { testFile: isTestPath(proposal.path) },
          );
      const decision = decideRules(state, violations, rulesSettings);
      for (const item of [...decision.blocking, ...decision.warnings]) {
        hitRules.add(item.ruleId);
      }
      if (decision.blocking.length > 0) {
        for (const item of decision.blocking) {
          blockingRules.add(item.ruleId);
        }
        blockedReasons.push(formatBlockReason(proposal.path, decision.blocking));
        continue;
      }
      callPaths.push(proposal.path);
      if (
        decision.warnings.length > 0
        || decision.degradedRules.length > 0
        || proposal.uncertain
      ) {
        callWarnings.push({
          path: proposal.path,
          violations: decision.warnings,
          degradedRules: decision.degradedRules,
          note: proposal.uncertain
            ? 'This edit could not be checked against the surrounding file, so it was not blocked. Check the change yourself before relying on it.'
            : undefined,
        });
      }
    }

    if (checkedProposal) {
      updateCleanBreakers(state, hitRules, rulesSettings.resetAfter);
    }
    if (blockedReasons.length > 0) {
      for (const ruleId of blockingRules) {
        incrementFires(state, ruleId);
      }
      throw new Error(blockedReasons.join('\n'));
    }

    if (callPaths.length > 0) {
      state.pendingPaths.set(event.id, callPaths);
    }
    if (callWarnings.length > 0) {
      state.pendingWarnings.set(event.id, callWarnings);
    }
  });

  await ctx.tool.hook('execute.after', (event) => {
    if (!isFileMutationTool(event.tool)) {
      return;
    }
    const state = sessions.get(event.sessionID);
    const pendingEntries = state.pendingWarnings.get(event.id);
    state.pendingWarnings.delete(event.id);
    const touchedPaths = state.pendingPaths.get(event.id);
    state.pendingPaths.delete(event.id);

    if (event.status !== 'completed') {
      return;
    }
    if (touchedPaths !== undefined) {
      for (const targetPath of touchedPaths) {
        state.openNotes.delete(targetPath);
      }
    }
    if (pendingEntries === undefined || pendingEntries.length === 0) {
      return;
    }

    const findingBlocks: string[] = [];
    for (const pending of pendingEntries) {
      state.openNotes.delete(pending.path);
      for (const ruleId of pending.degradedRules) {
        state.degradedRules.add(ruleId);
      }
      if (pending.violations.length > 0) {
        const ruleSet = new Set<RuleId>();
        for (const item of pending.violations) {
          if (item.severity === SEVERITY.hint) {
            continue;
          }
          ruleSet.add(item.ruleId);
        }
        state.openNotes.set(pending.path, ruleSet);
      }
      const findings =
        pending.violations.length === 0
          ? (pending.note ?? '')
          : `${formatWarnings(pending.path, pending.violations)}${
            pending.note === undefined ? '' : `\n${pending.note}`
          }`;
      if (findings.length > 0) {
        findingBlocks.push(findings);
      }
    }

    if (findingBlocks.length > 0) {
      event.result = appendTextToToolResult(
        event.result,
        findingBlocks.join('\n\n'),
      );
    }
  });
}

interface ProposedChange {
  readonly path: string;
  readonly language: ReturnType<typeof languageForPath>;
  readonly lines: readonly AddedLine[];
  readonly source: string | undefined;
  readonly uncertain: boolean;
}

function toProposedChange(
  operation: MutationOperation,
  cwd: string,
): ProposedChange | undefined {
  if (operation.kind === 'delete') {
    return undefined;
  }
  if (operation.kind === 'write') {
    const previous = readExisting(cwd, operation.path);
    return {
      path: operation.path,
      language: languageForPath(operation.path),
      lines: addedLinesWithPositions(previous, operation.content),
      source: operation.content,
      uncertain: false,
    };
  }
  if (operation.kind === 'edit') {
    const previous = readExisting(cwd, operation.path);
    const proposed =
      previous === undefined
        ? undefined
        : applyEdits(previous, operation.edits, operation.replaceAll);
    return {
      path: operation.path,
      language: languageForPath(operation.path),
      lines:
        proposed === undefined
          ? []
          : addedLinesWithPositions(previous, proposed),
      source: proposed,
      uncertain: proposed === undefined,
    };
  }
  const previous = readExisting(cwd, operation.sourcePath ?? operation.path);
  const proposed =
    previous === undefined
      ? undefined
      : applyPatchHunks(previous, operation.hunks);
  return {
    path: operation.path,
    language: languageForPath(operation.path),
    lines:
      proposed === undefined
        ? operation.addedLines.map((text, index) => ({ line: index + 1, text }))
        : addedLinesWithPositions(previous, proposed),
    source: proposed ?? operation.addedLines.join('\n'),
    uncertain: proposed === undefined,
  };
}

function readExisting(cwd: string, path: string): string | undefined {
  const absolute = resolveFileToolPath(cwd, path);
  if (absolute === undefined) {
    return undefined;
  }
  return readFileIfExists(absolute);
}

interface TextRange {
  readonly start: number;
  readonly end: number;
}

interface SourceLine {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly contentEnd: number;
  readonly newline: boolean;
}

function normalizeEditVariants(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ');
}

function exactRanges(source: string, needle: string): readonly TextRange[] {
  if (needle.length === 0) {
    return [];
  }
  const ranges: TextRange[] = [];
  let from = 0;
  while (from <= source.length) {
    const index = source.indexOf(needle, from);
    if (index < 0) {
      break;
    }
    ranges.push({ start: index, end: index + needle.length });
    from = index + needle.length;
  }
  return ranges;
}

function sourceLines(source: string): readonly SourceLine[] {
  const lines: SourceLine[] = [];
  const pattern = /[^\n]*(?:\n|$)/g;
  for (const match of source.matchAll(pattern)) {
    const raw = match[0];
    if (raw.length === 0) {
      continue;
    }
    const start = match.index ?? 0;
    const newline = raw.endsWith('\n');
    const text = newline ? raw.slice(0, -1) : raw;
    lines.push({
      start,
      end: start + raw.length,
      text,
      contentEnd: start + text.length - (text.endsWith('\r') ? 1 : 0),
      newline,
    });
  }
  return lines;
}

function fallbackRanges(
  source: string,
  oldText: string,
): readonly TextRange[] {
  const oldHasNewline = oldText.endsWith('\n');
  const oldLines = oldText.split('\n');
  if (oldHasNewline) {
    oldLines.pop();
  }
  if (oldLines.length === 0) {
    return [];
  }
  const lines = sourceLines(source);
  const ranges: TextRange[] = [];
  let index = 0;
  while (index + oldLines.length <= lines.length) {
    const first = lines[index];
    const last = lines[index + oldLines.length - 1];
    if (first === undefined || last === undefined) {
      break;
    }
    let matches = true;
    for (let offset = 0; offset < oldLines.length; offset += 1) {
      const line = lines[index + offset];
      const oldLine = oldLines[offset];
      if (
        line === undefined
        || oldLine === undefined
        || normalizeEditVariants(line.text.trimEnd())
          !== normalizeEditVariants(oldLine.trimEnd())
      ) {
        matches = false;
        break;
      }
    }
    if (!matches) {
      index += 1;
      continue;
    }
    if (oldHasNewline && !last.newline) {
      index += 1;
      continue;
    }
    ranges.push({
      start: first.start,
      end: oldHasNewline ? last.end : last.contentEnd,
    });
    index += oldLines.length;
  }
  return ranges;
}

function applyRanges(
  source: string,
  ranges: readonly TextRange[],
  replacement: string,
  replaceAll: boolean,
): string | undefined {
  if (ranges.length === 0) {
    return undefined;
  }
  if (ranges.length > 1 && !replaceAll) {
    return undefined;
  }
  const selected = replaceAll ? ranges : ranges.slice(0, 1);
  let next = source;
  for (const range of [...selected].reverse()) {
    next = `${next.slice(0, range.start)}${replacement}${next.slice(range.end)}`;
  }
  return next;
}

function applySingleEdit(
  source: string,
  oldText: string,
  newText: string,
  replaceAll: boolean,
): string | undefined {
  const exact = exactRanges(source, oldText);
  if (exact.length > 0) {
    return applyRanges(source, exact, newText, replaceAll);
  }
  const normalizedSource = normalizeEditVariants(source);
  const normalizedOld = normalizeEditVariants(oldText);
  const fallback = fallbackRanges(normalizedSource, normalizedOld);
  if (fallback.length === 0) {
    return undefined;
  }
  return applyRanges(
    normalizedSource,
    fallback,
    normalizeEditVariants(newText),
    replaceAll,
  );
}

function applyEdits(
  source: string,
  edits: readonly { readonly oldText: string; readonly newText: string }[],
  replaceAll: boolean,
): string | undefined {
  let next = source.replaceAll('\r\n', '\n');
  for (const edit of edits) {
    const applied = applySingleEdit(
      next,
      edit.oldText.replaceAll('\r\n', '\n'),
      edit.newText.replaceAll('\r\n', '\n'),
      replaceAll,
    );
    if (applied === undefined) {
      return undefined;
    }
    next = applied;
  }
  return next;
}

function counterFor(state: RulesState, ruleId: RuleId): RuleBreakerCounter {
  let counter = state.breakers.get(ruleId);
  if (counter === undefined) {
    counter = { blocks: 0, clean: 0 };
    state.breakers.set(ruleId, counter);
  }
  return counter;
}

function isDegraded(
  state: RulesState,
  ruleId: RuleId,
  degradeAfter: number = DEFAULT_SIDEROOM_SETTINGS.rules.degradeAfter,
): boolean {
  return (state.breakers.get(ruleId)?.blocks ?? 0) >= degradeAfter;
}

function incrementFires(state: RulesState, ruleId: RuleId): void {
  const counter = counterFor(state, ruleId);
  counter.blocks += 1;
  counter.clean = 0;
}

function updateCleanBreakers(
  state: RulesState,
  hitRules: ReadonlySet<RuleId>,
  resetAfter: number = DEFAULT_SIDEROOM_SETTINGS.rules.resetAfter,
): void {
  for (const ruleId of ALL_RULE_IDS) {
    const counter = state.breakers.get(ruleId);
    if (counter === undefined) {
      continue;
    }
    if (hitRules.has(ruleId)) {
      counter.clean = 0;
      continue;
    }
    counter.clean += 1;
    if (counter.clean >= resetAfter) {
      counter.blocks = 0;
      counter.clean = 0;
    }
  }
}
