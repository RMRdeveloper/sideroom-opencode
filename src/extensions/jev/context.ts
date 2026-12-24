import {
  type Dirent,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { parseTsconfigAliases, type PathAlias } from './aliases.ts';
import {
  collectModuleImports,
  importProbePaths,
  importsTarget,
} from './imports.ts';
import ignore, { type Ignore } from 'ignore';
import { LANGUAGE, languageForPath } from '../../shared/language.ts';
import {
  buildFileState,
  isSensitivePath,
  isTestPath,
  JEV_MODEL,
  type JevFileState,
  type JevRelatedFile,
  stateFitsBudget,
} from './model.ts';

const MAX_RELATED_FILES = 4;
const MAX_SCAN_FILES = 1_024;
const MAX_SCAN_DEPTH = 10;
const MAX_CANDIDATE_BYTES = 32_000;
const MAX_NEARBY_ENTRIES = 200;
const IGNORE_FILES = ['.gitignore', '.ignore', '.fdignore'] as const;
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'coverage']);

const NEARBY_DIRECTORIES = ['', '__tests__', 'tests', 'test'] as const;

const TEST_DIRECTORY_NAMES = new Set(['__tests__', 'tests', 'test']);

export interface BuildContextOptions {
  readonly maxRelatedFiles?: number;
  readonly scanForConsumers?: boolean;
  readonly model?: string;
  readonly onWarning?: (message: string) => void;
}

interface Candidate {
  readonly path: string;
  readonly body: string;
}

interface ScanResult {
  readonly candidates: readonly Candidate[];
  readonly partial: boolean;
}

interface CachedAliases {
  readonly mtimeMs: number;
  readonly size: number;
  readonly aliases: readonly PathAlias[];
}

const tsconfigAliasCache = new Map<string, CachedAliases>();
const warnedTsconfigKeys = new Set<string>();

export function buildContextualState(
  cwd: string,
  path: string,
  body: string,
  kind: string,
  lines: Parameters<typeof buildFileState>[3],
  options: BuildContextOptions = {},
): JevFileState | undefined {
  if (isSensitivePath(path)) {
    return undefined;
  }
  const model = options.model ?? JEV_MODEL;
  const base = buildFileState(path, body, kind, lines);
  if (!stateFitsBudget(base, model)) {
    return undefined;
  }

  const maxRelatedFiles = options.maxRelatedFiles ?? MAX_RELATED_FILES;
  const scanForConsumers = options.scanForConsumers ?? true;
  const root = realpathSync(cwd);
  const language = languageForPath(path);
  const aliases =
    language === LANGUAGE.typescript || language === LANGUAGE.javascript
      ? readTsconfigAliases(root, options.onWarning)
      : [];
  const imported = collectModuleImports({ path, body, aliases });

  if (maxRelatedFiles === 0) {
    const partial = imported.size > 0;
    const state = buildFileState(path, body, kind, lines, [], partial);
    return stateFitsBudget(state, model) ? state : undefined;
  }

  const scan = scanForConsumers
    ? scanSourceFiles(root, path)
    : directCandidates({ root, path, imported });
  const isRelatedTest = scanForConsumers ? isCompanionTest : isNearbyTest;
  const related: JevRelatedFile[] = [];
  let partial = scan.partial;
  const matches = scan.candidates
    .flatMap((candidate) => {
      const importedByTarget = importsTarget(imported, candidate.path);
      const consumesTarget =
        scanForConsumers &&
        importsTarget(
          collectModuleImports({
            path: candidate.path,
            body: candidate.body,
            aliases,
          }),
          path,
        );
      const companionTest = isRelatedTest(path, candidate.path);
      const testedSource = isRelatedTest(candidate.path, path);
      if (
        !importedByTarget &&
        !consumesTarget &&
        !companionTest &&
        !testedSource
      ) {
        return [];
      }
      return [
        {
          ...candidate,
          relation: isTestPath(candidate.path)
            ? 'test'
            : importedByTarget || testedSource
              ? 'imported'
              : 'consumer',
        } as const,
      ];
    })
    .sort((left, right) => {
      if (left.relation !== right.relation) {
        const priority = { test: 0, consumer: 1, imported: 2 };
        return priority[left.relation] - priority[right.relation];
      }
      return compareText(left.path, right.path);
    });

  for (const candidate of matches) {
    if (related.length >= maxRelatedFiles) {
      partial = true;
      break;
    }
    const next = [...related, candidate];
    if (!stateFitsBudget(buildFileState(path, body, kind, lines, next), model)) {
      partial = true;
      continue;
    }
    related.push(candidate);
  }
  if (
    [...imported].some(
      (name) =>
        !related.some((file) => importsTarget(new Set([name]), file.path)),
    )
  ) {
    partial = true;
  }
  while (
    related.length > 0 &&
    !stateFitsBudget(
      buildFileState(path, body, kind, lines, related, partial),
      model,
    )
  ) {
    related.pop();
    partial = true;
  }
  const state = buildFileState(path, body, kind, lines, related, partial);
  return stateFitsBudget(state, model) ? state : undefined;
}

function readTsconfigAliases(
  root: string,
  onWarning?: (message: string) => void,
): readonly PathAlias[] {
  const tsconfigPath = join(root, 'tsconfig.json');
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(tsconfigPath);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      tsconfigAliasCache.delete(root);
      return [];
    }
    throw error;
  }
  if (!stats.isFile() || stats.size > MAX_CANDIDATE_BYTES) {
    return [];
  }
  const cached = tsconfigAliasCache.get(root);
  if (
    cached !== undefined &&
    cached.mtimeMs === stats.mtimeMs &&
    cached.size === stats.size
  ) {
    return cached.aliases;
  }
  try {
    const aliases = parseTsconfigAliases(readFileSync(tsconfigPath, 'utf8'));
    tsconfigAliasCache.set(root, {
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      aliases,
    });
    return aliases;
  } catch {
    tsconfigAliasCache.set(root, {
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      aliases: [],
    });
    const warningKey = `${root}:${String(stats.mtimeMs)}:${String(stats.size)}`;
    if (!warnedTsconfigKeys.has(warningKey)) {
      warnedTsconfigKeys.add(warningKey);
      onWarning?.('Invalid tsconfig.json; skipping TypeScript path aliases.');
    }
    return [];
  }
}

function scanSourceFiles(root: string, editedPath: string): ScanResult {
  const candidates: Candidate[] = [];
  let visited = 0;
  let partial = false;

  function visit(
    directory: string,
    depth: number,
    patterns: readonly string[],
  ): void {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_FILES) {
      partial = true;
      return;
    }
    const localPatterns = [...patterns, ...readIgnorePatterns(directory, root)];
    const matcher = ignore().add(localPatterns);
    const entries = readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => compareText(a.name, b.name),
    );
    for (const entry of entries) {
      if (visited >= MAX_SCAN_FILES) {
        partial = true;
        return;
      }
      const absolute = join(directory, entry.name);
      const path = relative(root, absolute).split(sep).join('/');
      if (isSensitivePath(path)) {
        continue;
      }
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name) && !matcher.ignores(`${path}/`)) {
          visit(absolute, depth + 1, localPatterns);
        }
        continue;
      }
      if (
        !entry.isFile() ||
        matcher.ignores(path) ||
        path === editedPath ||
        languageForPath(path) === LANGUAGE.generic
      ) {
        continue;
      }
      visited += 1;
      if (statSync(absolute).size > MAX_CANDIDATE_BYTES) {
        partial = true;
        continue;
      }
      candidates.push({ path, body: readFileSync(absolute, 'utf8') });
    }
  }

  visit(root, 0, []);
  return { candidates, partial };
}

function readIgnorePatterns(directory: string, root: string): string[] {
  const prefix = relative(root, directory).split(sep).join('/');
  const rules: string[] = [];
  for (const name of IGNORE_FILES) {
    const file = join(directory, name);
    if (!exists(file)) {
      continue;
    }
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed || (trimmed.startsWith('#') && !trimmed.startsWith('\\#'))) {
        continue;
      }
      const negative = line.startsWith('!');
      const pattern = (negative ? line.slice(1) : line).replace(/^\//u, '');
      rules.push(
        `${negative ? '!' : ''}${prefix ? `${prefix}/` : ''}${pattern}`,
      );
    }
  }
  return rules;
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function isCompanionTest(source: string, candidate: string): boolean {
  if (
    isTestPath(source) ||
    !isTestPath(candidate) ||
    posix.dirname(source) !== posix.dirname(candidate)
  ) {
    return false;
  }
  const stem = posix.basename(source, extname(source));
  const testStem = posix.basename(candidate, extname(candidate));
  return (
    testStem === `${stem}.test` ||
    testStem === `${stem}.spec` ||
    testStem === `${stem}_test` ||
    testStem === `test_${stem}` ||
    testStem === `${stem}Test`
  );
}

function isNearbyTest(source: string, candidate: string): boolean {
  if (isTestPath(source) || !isTestPath(candidate)) {
    return false;
  }
  const stem = posix.basename(source, extname(source));
  const testStem = posix.basename(candidate, extname(candidate));
  if (
    testStem !== `${stem}.test` &&
    testStem !== `${stem}.spec` &&
    testStem !== `${stem}_test` &&
    testStem !== `test_${stem}` &&
    testStem !== `${stem}Test`
  ) {
    return false;
  }
  const sourceDirectory = posix.dirname(source);
  const candidateDirectory = posix.dirname(candidate);
  if (sourceDirectory === candidateDirectory) {
    return true;
  }
  return (
    TEST_DIRECTORY_NAMES.has(posix.basename(candidateDirectory)) &&
    posix.dirname(candidateDirectory) === sourceDirectory
  );
}

function directCandidates({
  root,
  path,
  imported,
}: {
  readonly root: string;
  readonly path: string;
  readonly imported: ReadonlySet<string>;
}): ScanResult {
  const candidates: Candidate[] = [];
  const seen = new Set<string>([path]);
  const ignoreCache = new Map<string, Ignore>();
  let partial = false;

  for (const name of imported) {
    const resolved = resolveImportedCandidate(root, name, ignoreCache);
    if (resolved === undefined) {
      partial = true;
      continue;
    }
    if (seen.has(resolved.path)) {
      continue;
    }
    seen.add(resolved.path);
    candidates.push(resolved);
  }

  for (const candidate of nearbyTestCandidates(root, path, ignoreCache)) {
    if (seen.has(candidate.path)) {
      continue;
    }
    seen.add(candidate.path);
    candidates.push(candidate);
  }

  return { candidates, partial };
}

function resolveImportedCandidate(
  root: string,
  name: string,
  ignoreCache: Map<string, Ignore>,
): Candidate | undefined {
  if (name.length === 0 || name.startsWith('..') || isAbsolute(name)) {
    return undefined;
  }
  for (const path of importProbePaths(name)) {
    const candidate = readCandidate(root, path, ignoreCache);
    if (candidate !== undefined) {
      return candidate;
    }
  }
  return undefined;
}

function nearbyTestCandidates(
  root: string,
  editedPath: string,
  ignoreCache: Map<string, Ignore>,
): Candidate[] {
  const directory = posix.dirname(editedPath);
  const parent = posix.dirname(directory);
  const directories = new Set<string>();
  for (const base of [directory, parent]) {
    for (const name of NEARBY_DIRECTORIES) {
      directories.add(name === '' ? base : posix.join(base, name));
    }
  }

  const candidates: Candidate[] = [];
  for (const current of directories) {
    for (const candidatePath of listFiles(root, current, ignoreCache)) {
      if (candidatePath === editedPath) {
        continue;
      }
      if (
        !isNearbyTest(editedPath, candidatePath) &&
        !isNearbyTest(candidatePath, editedPath)
      ) {
        continue;
      }
      const candidate = readCandidate(root, candidatePath, ignoreCache);
      if (candidate !== undefined) {
        candidates.push(candidate);
      }
    }
  }
  return candidates;
}

function hasSkippedDirectory(relativePath: string): boolean {
  for (const segment of relativePath.split('/')) {
    if (SKIP_DIRECTORIES.has(segment)) {
      return true;
    }
  }
  return false;
}

function directoryIgnoreMatcher(
  root: string,
  directory: string,
  ignoreCache: Map<string, Ignore>,
): Ignore {
  const normalized = directory === '.' ? '' : directory;
  const cached = ignoreCache.get(normalized);
  if (cached !== undefined) {
    return cached;
  }
  const rules: string[] = [];
  const absoluteDir = normalized === '' ? root : join(root, normalized);
  for (const name of IGNORE_FILES) {
    const file = join(absoluteDir, name);
    if (!exists(file)) {
      continue;
    }
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed || (trimmed.startsWith('#') && !trimmed.startsWith('\\#'))) {
        continue;
      }
      rules.push(line);
    }
  }
  const matcher = ignore().add(rules);
  ignoreCache.set(normalized, matcher);
  return matcher;
}

function isIgnoredPath({
  root,
  relativePath,
  isDirectory,
  ignoreCache,
}: {
  readonly root: string;
  readonly relativePath: string;
  readonly isDirectory: boolean;
  readonly ignoreCache: Map<string, Ignore>;
}): boolean {
  const normalized = posix.normalize(relativePath).replace(/^\.\//u, '');
  if (normalized === '' || normalized === '.') {
    return false;
  }
  const parts = normalized.split('/');
  let prefix = '';
  for (let index = 0; index < parts.length; index += 1) {
    const matcher = directoryIgnoreMatcher(root, prefix, ignoreCache);
    const tail = parts.slice(index).join('/');
    const target = isDirectory ? `${tail}/` : tail;
    if (matcher.ignores(target)) {
      return true;
    }
    if (index < parts.length - 1) {
      const currentSegment = parts[index] ?? '';
      if (matcher.ignores(`${currentSegment}/`)) {
        return true;
      }
      prefix = prefix === '' ? currentSegment : `${prefix}/${currentSegment}`;
    }
  }
  return false;
}

function isRealPathUnchanged(root: string, relativePath: string): boolean {
  const normalized = posix.normalize(relativePath).replace(/^\.\//u, '');
  const expected =
    normalized === '' || normalized === '.' ? root : resolve(root, normalized);
  try {
    const actual = realpathSync(expected);
    return actual === expected;
  } catch (error) {
    if (isMissingPath(error)) {
      return false;
    }
    throw error;
  }
}

function listFiles(
  root: string,
  directory: string,
  ignoreCache: Map<string, Ignore>,
): readonly string[] {
  const normalized = posix.normalize(directory).replace(/^\.\//u, '');
  if (
    normalized.startsWith('..') ||
    isAbsolute(normalized) ||
    (normalized !== '.' && normalized !== '' && isSensitivePath(normalized)) ||
    hasSkippedDirectory(normalized) ||
    isIgnoredPath({
      root,
      relativePath: normalized,
      isDirectory: true,
      ignoreCache,
    }) ||
    !isRealPathUnchanged(root, normalized)
  ) {
    return [];
  }
  let entries: Dirent[];
  try {
    entries = readdirSync(join(root, normalized), { withFileTypes: true });
  } catch (error) {
    if (isMissingPath(error)) {
      return [];
    }
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort(compareText)
    .slice(0, MAX_NEARBY_ENTRIES)
    .map((name) =>
      normalized === '.' || normalized === '' ? name : posix.join(normalized, name),
    );
}

function readCandidate(
  root: string,
  relativePath: string,
  ignoreCache: Map<string, Ignore>,
): Candidate | undefined {
  const normalized = posix.normalize(relativePath).replace(/^\.\//u, '');
  if (
    normalized.startsWith('..') ||
    isAbsolute(normalized) ||
    isSensitivePath(normalized) ||
    hasSkippedDirectory(normalized) ||
    languageForPath(normalized) === LANGUAGE.generic ||
    isIgnoredPath({
      root,
      relativePath: normalized,
      isDirectory: false,
      ignoreCache,
    })
  ) {
    return undefined;
  }
  const absolute = join(root, normalized);
  try {
    const stats = lstatSync(absolute);
    if (
      stats.isSymbolicLink() ||
      !stats.isFile() ||
      stats.size > MAX_CANDIDATE_BYTES ||
      !isRealPathUnchanged(root, normalized)
    ) {
      return undefined;
    }
    return { path: normalized, body: readFileSync(absolute, 'utf8') };
  } catch (error) {
    if (isMissingPath(error)) {
      return undefined;
    }
    throw error;
  }
}

function isMissingPath(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}
