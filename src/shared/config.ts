import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ALL_RULE_IDS, type RuleId } from '../extensions/rules/catalog.ts';
import { isMissingFile } from './read-file.ts';

export const SIDEROOM_CONFIG_FILE = 'sideroom.json';
export const DEFAULT_JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const DEFAULT_JEV_MODEL = 'jev-latest';
export const DEFAULT_JEV_CUTOFF = 0.8;
export const DEFAULT_JEV_GATE = 0.6;
export const DEFAULT_JEV_MAX_NOTES = 3;
export const DEFAULT_JEV_TIMEOUT_MS = 3_000;
export const DEFAULT_JEV_MAX_RELATED_FILES = 4;
const DEFAULT_JEV_CONCURRENCY = 2;
const MAX_JEV_CONCURRENCY = 4;
export const GUIDELINES_SESSION_TTL = 0;
const DEFAULT_NON_TRIVIAL_SOURCE_LINES = 15;
const DEFAULT_UNREVIEWED_DIFF_LINES = 80;
const DEFAULT_UNREVIEWED_DIFF_FILES = 3;
const SUBAGENT_REVIEW_MODES: readonly SubagentReviewMode[] = [
  'off',
  'once',
  'inherit',
];

const OWNER_ONLY_FILE_MODE = 0o600;
const OWNER_ONLY_DIRECTORY_MODE = 0o700;

export type SubagentReviewMode = 'off' | 'once' | 'inherit';

export interface GuidelinesSettings {
  readonly ttlTurns: number;
  readonly gateUnrecognized: boolean;
}

export interface RulesSettings {
  readonly blocking: readonly RuleId[];
  readonly notes: readonly RuleId[];
  readonly hints: readonly RuleId[];
  readonly degradeAfter: number;
  readonly resetAfter: number;
}

export interface ReviewSettings {
  readonly maxPasses: number;
  readonly skipWhenVerified: boolean;
  readonly nonTrivialSourceLines: number;
  readonly unreviewedDiffLines: number;
  readonly unreviewedDiffFiles: number;
  readonly subagents: SubagentReviewMode;
}

export interface JevSettings {
  readonly endpoint: string;
  readonly model: string;
  readonly cutoff: number;
  readonly gate: number;
  readonly maxNotes: number;
  readonly timeoutMs: number;
  readonly maxRelatedFiles: number;
  readonly scanForConsumers: boolean;
  readonly reviewQuestions: boolean;
  readonly reviewWorkflows: boolean;
  readonly reviewPlans: boolean;
  readonly concurrency: number;
  readonly calibrate: boolean;
}

export interface SideroomSettings {
  readonly guidelines: GuidelinesSettings;
  readonly review: ReviewSettings;
  readonly rules: RulesSettings;
  readonly jev: JevSettings;
}

export interface NormalizedSideroomSettings {
  readonly settings: SideroomSettings;
  readonly warnings: readonly string[];
}

export interface SideroomConfigResult {
  readonly settings: SideroomSettings;
  readonly warnings: readonly string[];
}

const DEFAULT_RULE_BLOCKING: readonly RuleId[] = [
  'braced-conditionals',
  'explicit-any',
  'explicit-error-handling',
];
const DEFAULT_RULE_NOTES: readonly RuleId[] = [
  'comments',
  'debug-artifacts',
  'suppressed-type-errors',
  'focused-tests',
];
const DEFAULT_RULE_HINTS: readonly RuleId[] = ['clear-names'];
const DEFAULT_RULE_DEGRADE_AFTER = 3;
const DEFAULT_RULE_RESET_AFTER = 5;

const TOP_LEVEL_KEYS: readonly string[] = [
  'guidelines',
  'review',
  'rules',
  'jev',
  'jevApiKey',
];

const SECTION_KEYS = {
  guidelines: ['ttlTurns', 'gateUnrecognized'],
  review: [
    'maxPasses',
    'skipWhenVerified',
    'nonTrivialSourceLines',
    'unreviewedDiffLines',
    'unreviewedDiffFiles',
    'subagents',
  ],
  rules: ['blocking', 'notes', 'hints', 'degradeAfter', 'resetAfter'],
  jev: [
    'endpoint',
    'model',
    'cutoff',
    'gate',
    'maxNotes',
    'timeoutMs',
    'maxRelatedFiles',
    'scanForConsumers',
    'reviewQuestions',
    'reviewWorkflows',
    'reviewPlans',
    'concurrency',
    'calibrate',
  ],
} as const;

export const DEFAULT_SIDEROOM_SETTINGS: SideroomSettings = {
  guidelines: {
    ttlTurns: GUIDELINES_SESSION_TTL,
    gateUnrecognized: false,
  },
  review: {
    maxPasses: 2,
    skipWhenVerified: true,
    nonTrivialSourceLines: DEFAULT_NON_TRIVIAL_SOURCE_LINES,
    unreviewedDiffLines: DEFAULT_UNREVIEWED_DIFF_LINES,
    unreviewedDiffFiles: DEFAULT_UNREVIEWED_DIFF_FILES,
    subagents: 'once',
  },
  rules: {
    blocking: DEFAULT_RULE_BLOCKING,
    notes: DEFAULT_RULE_NOTES,
    hints: DEFAULT_RULE_HINTS,
    degradeAfter: DEFAULT_RULE_DEGRADE_AFTER,
    resetAfter: DEFAULT_RULE_RESET_AFTER,
  },
  jev: {
    endpoint: DEFAULT_JEV_ENDPOINT,
    model: DEFAULT_JEV_MODEL,
    cutoff: DEFAULT_JEV_CUTOFF,
    gate: DEFAULT_JEV_GATE,
    maxNotes: DEFAULT_JEV_MAX_NOTES,
    timeoutMs: DEFAULT_JEV_TIMEOUT_MS,
    maxRelatedFiles: DEFAULT_JEV_MAX_RELATED_FILES,
    scanForConsumers: false,
    reviewQuestions: false,
    reviewWorkflows: true,
    reviewPlans: true,
    concurrency: DEFAULT_JEV_CONCURRENCY,
    calibrate: false,
  },
};

export function sideroomConfigPath(agentDirectory: string): string {
  return join(agentDirectory, SIDEROOM_CONFIG_FILE);
}

export function readRawConfigObject(
  configPath: string,
): Record<string, unknown> | undefined {
  let raw: string;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw error;
  }
  return parseJsonRecord(raw);
}

export function updateRawConfigObject(
  configPath: string,
  updater: (current: Record<string, unknown>) => Record<string, unknown>,
): void {
  const current = readRawConfigObject(configPath) ?? {};
  const next = updater({ ...current });
  if (Object.keys(next).length === 0) {
    rmSync(configPath, { force: true });
    return;
  }
  mkdirSync(dirname(configPath), {
    recursive: true,
    mode: OWNER_ONLY_DIRECTORY_MODE,
  });
  const payload = `${JSON.stringify(next, null, 2)}\n`;
  writeFileSync(configPath, payload, {
    encoding: 'utf8',
    mode: OWNER_ONLY_FILE_MODE,
  });
}

export function loadSideroomConfig(
  configPath: string,
  overrides?: unknown,
): SideroomConfigResult {
  const warnings: string[] = [];
  const fileRaw = readConfigFileObject(configPath, warnings);
  const overrideRaw = readOverrideObject(overrides, warnings);
  const merged = mergeConfigObjects(fileRaw, overrideRaw);
  const normalized = normalizeSideroomSettings(merged);
  warnings.push(...normalized.warnings);
  return { settings: normalized.settings, warnings };
}

export function loadSideroomSettings(
  configPath: string,
  overrides?: unknown,
): SideroomSettings {
  return loadSideroomConfig(configPath, overrides).settings;
}

function readConfigFileObject(
  configPath: string,
  warnings: string[],
): Record<string, unknown> | undefined {
  if (!existsSync(configPath)) {
    return undefined;
  }
  let raw: string;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (error) {
    warnings.push(`Cannot read sideroom.json: ${errorMessage(error)}`);
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      warnings.push('sideroom.json is not valid JSON');
      return undefined;
    }
    throw error;
  }
  if (!isRecord(parsed)) {
    warnings.push('sideroom.json root must be a JSON object');
    return undefined;
  }
  return parsed;
}

function readOverrideObject(
  overrides: unknown,
  warnings: string[],
): Record<string, unknown> | undefined {
  if (overrides === undefined || overrides === null) {
    return undefined;
  }
  if (!isRecord(overrides)) {
    warnings.push('Plugin options must be a JSON object');
    return undefined;
  }
  if (Object.keys(overrides).length === 0) {
    return undefined;
  }
  return overrides;
}

function mergeConfigObjects(
  base: Record<string, unknown> | undefined,
  overrides: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (base === undefined) {
    return overrides;
  }
  if (overrides === undefined) {
    return base;
  }
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    const existing = merged[key];
    merged[key] =
      isRecord(existing) && isRecord(value)
        ? { ...existing, ...value }
        : value;
  }
  return merged;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function normalizeSideroomSettings(
  raw: unknown,
): NormalizedSideroomSettings {
  const warnings: string[] = [];
  if (raw === undefined || raw === null) {
    return { settings: DEFAULT_SIDEROOM_SETTINGS, warnings };
  }
  if (!isRecord(raw)) {
    warnings.push('sideroom.json root must be a JSON object');
    return { settings: DEFAULT_SIDEROOM_SETTINGS, warnings };
  }
  warnUnknownKeys(raw, TOP_LEVEL_KEYS, 'sideroom.json', warnings);

  const guidelinesSection = readSection(raw, 'guidelines', warnings);
  const reviewSection = readSection(raw, 'review', warnings);
  const rulesSection = readSection(raw, 'rules', warnings);
  const jevSection = readSection(raw, 'jev', warnings);
  for (const sectionName of Object.keys(SECTION_KEYS) as Array<
    keyof typeof SECTION_KEYS
  >) {
    const section = raw[sectionName];
    if (isRecord(section)) {
      warnUnknownKeys(section, SECTION_KEYS[sectionName], sectionName, warnings);
    }
  }
  const ruleBuckets = readRuleBuckets(rulesSection, warnings);

  const settings: SideroomSettings = {
    guidelines: {
      ttlTurns: readNonNegativeInt({
        section: guidelinesSection,
        path: 'guidelines.ttlTurns',
        key: 'ttlTurns',
        fallback: DEFAULT_SIDEROOM_SETTINGS.guidelines.ttlTurns,
        warnings,
      }),
      gateUnrecognized: readBoolean({
        section: guidelinesSection,
        path: 'guidelines.gateUnrecognized',
        key: 'gateUnrecognized',
        fallback: DEFAULT_SIDEROOM_SETTINGS.guidelines.gateUnrecognized,
        warnings,
      }),
    },
    review: {
      maxPasses: readPositiveInt({
        section: reviewSection,
        path: 'review.maxPasses',
        key: 'maxPasses',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.maxPasses,
        warnings,
      }),
      skipWhenVerified: readBoolean({
        section: reviewSection,
        path: 'review.skipWhenVerified',
        key: 'skipWhenVerified',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.skipWhenVerified,
        warnings,
      }),
      nonTrivialSourceLines: readNonNegativeInt({
        section: reviewSection,
        path: 'review.nonTrivialSourceLines',
        key: 'nonTrivialSourceLines',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.nonTrivialSourceLines,
        warnings,
      }),
      unreviewedDiffLines: readNonNegativeInt({
        section: reviewSection,
        path: 'review.unreviewedDiffLines',
        key: 'unreviewedDiffLines',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.unreviewedDiffLines,
        warnings,
      }),
      unreviewedDiffFiles: readNonNegativeInt({
        section: reviewSection,
        path: 'review.unreviewedDiffFiles',
        key: 'unreviewedDiffFiles',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.unreviewedDiffFiles,
        warnings,
      }),
      subagents: readChoice({
        section: reviewSection,
        path: 'review.subagents',
        key: 'subagents',
        fallback: DEFAULT_SIDEROOM_SETTINGS.review.subagents,
        warnings,
        allowed: SUBAGENT_REVIEW_MODES,
      }),
    },
    rules: {
      blocking: ruleBuckets.blocking,
      notes: ruleBuckets.notes,
      hints: ruleBuckets.hints,
      degradeAfter: readPositiveInt({
        section: rulesSection,
        path: 'rules.degradeAfter',
        key: 'degradeAfter',
        fallback: DEFAULT_SIDEROOM_SETTINGS.rules.degradeAfter,
        warnings,
      }),
      resetAfter: readPositiveInt({
        section: rulesSection,
        path: 'rules.resetAfter',
        key: 'resetAfter',
        fallback: DEFAULT_SIDEROOM_SETTINGS.rules.resetAfter,
        warnings,
      }),
    },
    jev: {
      endpoint: readHttpUrl({
        section: jevSection,
        path: 'jev.endpoint',
        key: 'endpoint',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.endpoint,
        warnings,
      }),
      model: readNonEmptyString({
        section: jevSection,
        path: 'jev.model',
        key: 'model',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.model,
        warnings,
      }),
      cutoff: readRatio({
        section: jevSection,
        path: 'jev.cutoff',
        key: 'cutoff',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.cutoff,
        warnings,
      }),
      gate: readRatio({
        section: jevSection,
        path: 'jev.gate',
        key: 'gate',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.gate,
        warnings,
      }),
      maxNotes: readNonNegativeInt({
        section: jevSection,
        path: 'jev.maxNotes',
        key: 'maxNotes',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.maxNotes,
        warnings,
      }),
      timeoutMs: readPositiveInt({
        section: jevSection,
        path: 'jev.timeoutMs',
        key: 'timeoutMs',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.timeoutMs,
        warnings,
      }),
      maxRelatedFiles: readNonNegativeInt({
        section: jevSection,
        path: 'jev.maxRelatedFiles',
        key: 'maxRelatedFiles',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.maxRelatedFiles,
        warnings,
      }),
      scanForConsumers: readBoolean({
        section: jevSection,
        path: 'jev.scanForConsumers',
        key: 'scanForConsumers',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.scanForConsumers,
        warnings,
      }),
      calibrate: readBoolean({
        section: jevSection,
        path: 'jev.calibrate',
        key: 'calibrate',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.calibrate,
        warnings,
      }),
      reviewQuestions: readBoolean({
        section: jevSection,
        path: 'jev.reviewQuestions',
        key: 'reviewQuestions',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.reviewQuestions,
        warnings,
      }),
      reviewWorkflows: readBoolean({
        section: jevSection,
        path: 'jev.reviewWorkflows',
        key: 'reviewWorkflows',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.reviewWorkflows,
        warnings,
      }),
      reviewPlans: readBoolean({
        section: jevSection,
        path: 'jev.reviewPlans',
        key: 'reviewPlans',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.reviewPlans,
        warnings,
      }),
      concurrency: readIntBetween({
        section: jevSection,
        path: 'jev.concurrency',
        key: 'concurrency',
        fallback: DEFAULT_SIDEROOM_SETTINGS.jev.concurrency,
        warnings,
        minimum: 1,
        maximum: MAX_JEV_CONCURRENCY,
      }),
    },
  };

  return { settings, warnings };
}

function parseJsonRecord(raw: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
  return isRecord(parsed) ? parsed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSection(
  root: Record<string, unknown>,
  key: string,
  warnings: string[],
): Record<string, unknown> {
  const value = root[key];
  if (value === undefined || value === null) {
    return {};
  }
  if (!isRecord(value)) {
    warnings.push(`${key} must be an object`);
    return {};
  }
  return value;
}

interface FieldSpec<T> {
  readonly section: Record<string, unknown>;
  readonly key: string;
  readonly path: string;
  readonly fallback: T;
  readonly warnings: string[];
}

function readBoolean({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<boolean>): boolean {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (typeof candidate !== 'boolean') {
    warnings.push(`${path} must be a boolean`);
    return fallback;
  }
  return candidate;
}

function warnUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  scope: string,
  warnings: string[],
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      warnings.push(`Unknown ${scope} key: ${key}`);
    }
  }
}

function readRuleBuckets(
  section: Record<string, unknown>,
  warnings: string[],
): Pick<RulesSettings, 'blocking' | 'notes' | 'hints'> {
  const blocking = readRuleList({
    section,
    key: 'blocking',
    path: 'rules.blocking',
    fallback: DEFAULT_SIDEROOM_SETTINGS.rules.blocking,
    warnings,
  });
  const rawNotes = readRuleList({
    section,
    key: 'notes',
    path: 'rules.notes',
    fallback: DEFAULT_SIDEROOM_SETTINGS.rules.notes,
    warnings,
  });
  const rawHints = readRuleList({
    section,
    key: 'hints',
    path: 'rules.hints',
    fallback: DEFAULT_SIDEROOM_SETTINGS.rules.hints,
    warnings,
  });
  const assigned = new Set<RuleId>(blocking);
  const notes = rawNotes.filter((ruleId) => {
    if (assigned.has(ruleId)) {
      warnings.push(
        `Rule "${ruleId}" is listed in more than one rules bucket; keeping the first assignment`,
      );
      return false;
    }
    assigned.add(ruleId);
    return true;
  });
  const hints = rawHints.filter((ruleId) => {
    if (assigned.has(ruleId)) {
      warnings.push(
        `Rule "${ruleId}" is listed in more than one rules bucket; keeping the first assignment`,
      );
      return false;
    }
    assigned.add(ruleId);
    return true;
  });
  return { blocking, notes, hints };
}

function readRuleList({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<readonly RuleId[]>): readonly RuleId[] {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (!Array.isArray(candidate)) {
    warnings.push(`${path} must be a list of rule ids`);
    return fallback;
  }
  const values: RuleId[] = [];
  for (const entry of candidate) {
    if (typeof entry !== 'string' || !isRuleId(entry)) {
      warnings.push(`${path} contains an unknown rule: ${String(entry)}`);
      return fallback;
    }
    if (!values.includes(entry)) {
      values.push(entry);
    }
  }
  return values;
}

function isRuleId(value: string): value is RuleId {
  return (ALL_RULE_IDS as readonly string[]).includes(value);
}

interface ChoiceSpec<T extends string> extends FieldSpec<T> {
  readonly allowed: readonly T[];
}

function readChoice<T extends string>({
  section,
  key,
  path,
  fallback,
  warnings,
  allowed,
}: ChoiceSpec<T>): T {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (typeof candidate !== 'string' || !allowed.includes(candidate as T)) {
    warnings.push(`${path} must be one of: ${allowed.join(', ')}`);
    return fallback;
  }
  return candidate as T;
}

function readPositiveInt({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<number>): number {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (
    typeof candidate !== 'number' ||
    !Number.isInteger(candidate) ||
    candidate < 1
  ) {
    warnings.push(`${path} must be a positive integer`);
    return fallback;
  }
  return candidate;
}

interface BoundedIntSpec extends FieldSpec<number> {
  readonly minimum: number;
  readonly maximum: number;
}

function readIntBetween({
  section,
  key,
  path,
  fallback,
  warnings,
  minimum,
  maximum,
}: BoundedIntSpec): number {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (
    typeof candidate !== 'number' ||
    !Number.isInteger(candidate) ||
    candidate < minimum ||
    candidate > maximum
  ) {
    warnings.push(
      `${path} must be an integer between ${String(minimum)} and ${String(maximum)}`,
    );
    return fallback;
  }
  return candidate;
}

function readNonNegativeInt({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<number>): number {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (
    typeof candidate !== 'number' ||
    !Number.isInteger(candidate) ||
    candidate < 0
  ) {
    warnings.push(`${path} must be a non-negative integer`);
    return fallback;
  }
  return candidate;
}

function readRatio({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<number>): number {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (
    typeof candidate !== 'number' ||
    !Number.isFinite(candidate) ||
    candidate < 0 ||
    candidate > 1
  ) {
    warnings.push(`${path} must be a number between 0 and 1`);
    return fallback;
  }
  return candidate;
}

function readNonEmptyString({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<string>): string {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    warnings.push(`${path} must be a non-empty string`);
    return fallback;
  }
  return candidate.trim();
}

function readHttpUrl({
  section,
  key,
  path,
  fallback,
  warnings,
}: FieldSpec<string>): string {
  const candidate = section[key];
  if (candidate === undefined) {
    return fallback;
  }
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    warnings.push(`${path} must be a valid http or https URL`);
    return fallback;
  }
  const trimmed = candidate.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    warnings.push(`${path} must be a valid http or https URL`);
    return fallback;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    warnings.push(`${path} must be a valid http or https URL`);
    return fallback;
  }
  return trimmed;
}
