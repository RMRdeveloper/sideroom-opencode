import type { Plugin } from '@opencode/plugin';
import {
  type AddedLine,
  addedLinesWithPositions,
} from '../../shared/added-lines.ts';
import type { OpenRuleNotes, RulesStatus, SideroomBus } from '../../shared/bus.ts';
import { resolveFileToolPath } from '../../shared/file-path.ts';
import { languageForPath } from '../../shared/language.ts';
import {
  appendTextToToolResult,
  applyPatchHunks,
  extractMutationOperations,
  isFileMutationTool,
  type MutationOperation,
} from '../../shared/opencode-tools.ts';
import { readFileIfExists } from '../../shared/read-file.ts';
import { createSessionRegistry } from '../../shared/session-state.ts';
import { isTestPath } from '../../shared/source-path.ts';
import {
  RULE_LABEL,
  RULE_SEVERITY,
  type RuleId,
  SEVERITY,
} from './catalog.ts';
import { evaluateContextualChange } from './checks.ts';
import {
  formatBlockReason,
  formatWarnings,
  type RuleViolation,
} from './model.ts';

const BLOCK_DEGRADE_AFTER = 3;
const CLEAN_RESET_AFTER = 5;
const ALL_RULE_IDS = Object.keys(RULE_SEVERITY) as RuleId[];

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
): RulesDecision {
  const blocking: RuleViolation[] = [];
  const warnings: RuleViolation[] = [];
  const degradedRules = new Set<RuleId>();

  for (const item of violations) {
    if (item.severity === SEVERITY.block) {
      if (isDegraded(state, item.ruleId)) {
        warnings.push(item);
        degradedRules.add(item.ruleId);
      } else {
        blocking.push(item);
      }
      continue;
    }
    warnings.push(item);
  }

  return {
    blocking,
    warnings,
    degradedRules: [...degradedRules],
    note: undefined,
  };
}

export async function registerRulesGuard(
  ctx: Plugin.Context,
  bus: SideroomBus,
): Promise<void> {
  const sessions = createSessionRegistry(createRulesState);

  bus.registerRulesStatusProvider((sessionID) =>
    rulesStatusSnapshot(sessions.get(sessionID)),
  );

  await ctx.session.hook('prompt', (event) => {
    resetRulesState(sessions.get(event.sessionID));
  });

  await ctx.session.hook('compaction', (event) => {
    resetRulesState(sessions.get(event.sessionID));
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
    const callWarnings: PendingWarningEntry[] = [];
    const callPaths: string[] = [];

    for (const operation of operations) {
      const proposal = toProposedChange(operation, cwd);
      if (proposal === undefined) {
        continue;
      }
      const violations =
        proposal.source === undefined
          ? []
          : evaluateContextualChange(
            proposal.language,
            proposal.source,
            proposal.lines,
            { testFile: isTestPath(proposal.path) },
          );
      const decision = decideRules(state, violations);
      const blockReason = applyRulesOutcome(state, proposal.path, {
        ...decision,
        note: proposal.uncertain
          ? 'This edit could not be checked against the surrounding file, so it was not blocked. Check the change yourself before relying on it.'
          : undefined,
      }, callWarnings, callPaths);
      if (blockReason !== undefined) {
        throw new Error(blockReason);
      }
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

function applyRulesOutcome(
  state: RulesState,
  path: string,
  decision: RulesDecision,
  callWarnings: PendingWarningEntry[],
  callPaths: string[],
): string | undefined {
  const hitRules = new Set<RuleId>([
    ...decision.blocking.map((item) => item.ruleId),
    ...decision.warnings.map((item) => item.ruleId),
  ]);
  updateCleanBreakers(state, hitRules);

  if (decision.blocking.length > 0) {
    const blockedRuleIds = new Set(
      decision.blocking.map((item) => item.ruleId),
    );
    for (const ruleId of blockedRuleIds) {
      incrementFires(state, ruleId);
    }
    return formatBlockReason(path, decision.blocking);
  }

  callPaths.push(path);
  if (
    decision.warnings.length > 0 ||
    decision.degradedRules.length > 0 ||
    decision.note !== undefined
  ) {
    callWarnings.push({
      path,
      violations: decision.warnings,
      degradedRules: decision.degradedRules,
      note: decision.note,
    });
  }
  return undefined;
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
  const previous = readExisting(cwd, operation.path);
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

function applyEdits(
  source: string,
  edits: readonly { readonly oldText: string; readonly newText: string }[],
  replaceAll: boolean,
): string | undefined {
  let next = source;
  for (const edit of edits) {
    if (replaceAll) {
      if (!next.includes(edit.oldText)) {
        return undefined;
      }
      next = next.replaceAll(edit.oldText, edit.newText);
      continue;
    }
    const start = next.indexOf(edit.oldText);
    if (
      start < 0 ||
      next.indexOf(edit.oldText, start + edit.oldText.length) >= 0
    ) {
      return undefined;
    }
    next = `${next.slice(0, start)}${edit.newText}${next.slice(start + edit.oldText.length)}`;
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

function isDegraded(state: RulesState, ruleId: RuleId): boolean {
  return (state.breakers.get(ruleId)?.blocks ?? 0) >= BLOCK_DEGRADE_AFTER;
}

function incrementFires(state: RulesState, ruleId: RuleId): void {
  const counter = counterFor(state, ruleId);
  counter.blocks += 1;
  counter.clean = 0;
}

function updateCleanBreakers(
  state: RulesState,
  hitRules: ReadonlySet<RuleId>,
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
    if (counter.clean >= CLEAN_RESET_AFTER) {
      counter.blocks = 0;
      counter.clean = 0;
    }
  }
}
