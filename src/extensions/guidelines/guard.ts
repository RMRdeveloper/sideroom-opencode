import { readFileSync, realpathSync } from 'node:fs';
import type { Plugin } from '@opencode/plugin';
import { GUIDELINES_SESSION_TTL } from '../../shared/config.ts';
import { resolveFileToolPath } from '../../shared/file-path.ts';
import {
  extractMutationOperations,
  extractReadOperation,
  extractTextFromToolResult,
  isFileMutationTool,
  READ_TOOL,
} from '../../shared/opencode-tools.ts';
import type { SessionRegistry } from '../../shared/session-state.ts';
import {
  GUIDELINE_SKILL_PATH,
  GUIDELINES_TOOL_NAME,
  LANGUAGE_GUIDES,
  languageGuideFor,
} from './catalog.ts';
import type { GuidelinesToolResult } from './execute.ts';

interface PendingRead {
  readonly path: string;
  readonly cwd: string;
  readonly partial: boolean;
}

export interface GuidelineReadState {
  skillRead: boolean;
  turn: number;
  skillReadAt: number | undefined;
  readonly languageGuidesRead: Set<string>;
  readonly languageGuidesReadAt: Map<string, number>;
  readonly pendingLoads: Map<string, GuidelinesToolResult>;
  readonly pendingReads: Map<string, PendingRead>;
}

export function createGuidelineReadState(): GuidelineReadState {
  return {
    skillRead: false,
    turn: 0,
    skillReadAt: undefined,
    languageGuidesRead: new Set(),
    languageGuidesReadAt: new Map(),
    pendingLoads: new Map(),
    pendingReads: new Map(),
  };
}

export function resetGuidelineReadState(state: GuidelineReadState): void {
  state.skillRead = false;
  state.skillReadAt = undefined;
  state.languageGuidesRead.clear();
  state.languageGuidesReadAt.clear();
  state.pendingLoads.clear();
  state.pendingReads.clear();
}

export function advanceGuidelineTurn(
  state: GuidelineReadState,
  ttlTurns: number = GUIDELINES_SESSION_TTL,
): void {
  state.turn += 1;
  state.pendingLoads.clear();
  state.pendingReads.clear();
  if (ttlTurns === GUIDELINES_SESSION_TTL) {
    return;
  }
  if (ttlTurns <= 1) {
    resetGuidelineReadState(state);
    return;
  }
  if (
    state.skillRead &&
    (state.skillReadAt === undefined ||
      state.turn - state.skillReadAt >= ttlTurns)
  ) {
    state.skillRead = false;
    state.skillReadAt = undefined;
  }
  for (const guidePath of [...state.languageGuidesRead]) {
    const loadedAt = state.languageGuidesReadAt.get(guidePath);
    if (loadedAt === undefined || state.turn - loadedAt >= ttlTurns) {
      state.languageGuidesRead.delete(guidePath);
      state.languageGuidesReadAt.delete(guidePath);
    }
  }
}

export function recordGuidelineRead(
  state: GuidelineReadState,
  targetPath: string,
  cwd: string,
): void {
  const resolved = canonicalizePath(resolveFileToolPath(cwd, targetPath));
  if (resolved === undefined) {
    return;
  }
  if (resolved === canonicalizePath(GUIDELINE_SKILL_PATH)) {
    state.skillRead = true;
    state.skillReadAt = state.turn;
    return;
  }
  for (const guide of LANGUAGE_GUIDES) {
    if (resolved === canonicalizePath(guide.path)) {
      state.languageGuidesRead.add(guide.path);
      state.languageGuidesReadAt.set(guide.path, state.turn);
      return;
    }
  }
}

export function missingGuidelinesReason(
  state: GuidelineReadState,
  targetPath: string,
  gateUnrecognized = false,
): string | undefined {
  const requiredGuide = languageGuideFor(targetPath);
  if (requiredGuide === undefined && !gateUnrecognized) {
    return undefined;
  }
  const missingSkill = !state.skillRead;
  const missingGuide =
    requiredGuide !== undefined
    && !state.languageGuidesRead.has(requiredGuide);
  if (!missingSkill && !missingGuide) {
    return undefined;
  }
  const needed: string[] = [];
  if (missingSkill) {
    needed.push(GUIDELINE_SKILL_PATH);
  }
  if (missingGuide && requiredGuide !== undefined) {
    needed.push(requiredGuide);
  }
  return `Blocked: load the Sideroom coding guidelines before editing ${targetPath}. Call ${GUIDELINES_TOOL_NAME}({ path: ${JSON.stringify(targetPath)} }) directly (or read in full without offset/limit: ${needed.join(', ')}).`;
}

export async function registerGuidelineGuard(
  ctx: Plugin.Context,
  sessions: SessionRegistry<GuidelineReadState>,
  options: { readonly isGateUnrecognized?: () => boolean } = {},
): Promise<void> {
  await ctx.tool.hook('execute.before', (event) => {
    const state = sessions.get(event.sessionID);
    const readOp = extractReadOperation(event.tool, event.input);
    if (readOp !== undefined) {
      state.pendingReads.set(event.id, {
        path: readOp.path,
        cwd: ctx.location.directory,
        partial: readOp.partial,
      });
      return;
    }

    if (!isFileMutationTool(event.tool)) {
      return;
    }
    const operations = extractMutationOperations(event.tool, event.input);
    const missing: string[] = [];
    for (const operation of operations) {
      if (operation.kind === 'delete') {
        continue;
      }
      const reason = missingGuidelinesReason(
        state,
        operation.path,
        options.isGateUnrecognized?.() === true,
      );
      if (reason !== undefined) {
        missing.push(reason);
      }
    }
    if (missing.length > 0) {
      throw new Error([...new Set(missing)].join('\n'));
    }
  });

  await ctx.tool.hook('execute.after', (event) => {
    const state = sessions.get(event.sessionID);

    if (event.tool === GUIDELINES_TOOL_NAME) {
      const delivered = state.pendingLoads.get(event.id);
      state.pendingLoads.delete(event.id);
      if (
        event.status !== 'completed'
        || event.codemode
        || delivered === undefined
        || !deliveredGuidelines(event.result, delivered)
      ) {
        return;
      }
      for (const loadedPath of delivered.details.paths) {
        recordGuidelineRead(state, loadedPath, ctx.location.directory);
      }
      return;
    }

    if (event.tool === READ_TOOL) {
      const pending = state.pendingReads.get(event.id);
      state.pendingReads.delete(event.id);
      if (
        pending === undefined ||
        pending.partial ||
        event.status !== 'completed' ||
        event.codemode ||
        event.result.metadata?.truncated === true
      ) {
        return;
      }
      const resultText = extractTextFromToolResult(event.result);
      if (readMatchesDocument(resultText, pending.path, pending.cwd)) {
        recordGuidelineRead(state, pending.path, pending.cwd);
      }
    }
  });
}

function deliveredGuidelines(
  result: unknown,
  delivered: GuidelinesToolResult,
): boolean {
  if (typeof result !== 'object' || result === null || !('content' in result)) {
    return false;
  }
  const content = (result as { readonly content?: unknown }).content;
  if (!Array.isArray(content) || content.length !== delivered.content.length) {
    return false;
  }
  return delivered.content.every((part, index) => {
    const actual = content[index] as
      | { readonly type?: unknown; readonly text?: unknown }
      | undefined;
    return (
      actual !== undefined
      && actual.type === 'text'
      && actual.text === part.text
    );
  });
}

function readMatchesDocument(
  resultText: string,
  targetPath: string,
  cwd: string,
): boolean {
  const absolute = resolveFileToolPath(cwd, targetPath);
  if (absolute === undefined) {
    return false;
  }
  const canonical = canonicalizePath(absolute);
  const tracked = [
    canonicalizePath(GUIDELINE_SKILL_PATH),
    ...LANGUAGE_GUIDES.map((guide) => canonicalizePath(guide.path)),
  ];
  if (!tracked.includes(canonical)) {
    return false;
  }
  let fileContent: string;
  try {
    fileContent = readFileSync(absolute, 'utf8');
  } catch {
    return false;
  }
  const stripped = stripLineNumbers(resultText);
  return (
    resultText.includes(fileContent.trim()) ||
    stripped.includes(fileContent.trim())
  );
}

function stripLineNumbers(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+[|:\t]\s?/, ''))
    .join('\n');
}

function canonicalizePath(filePath: string | undefined): string | undefined {
  if (filePath === undefined) {
    return undefined;
  }
  try {
    return realpathSync.native(filePath);
  } catch {
    return filePath;
  }
}
