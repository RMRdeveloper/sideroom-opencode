import { readFileSync } from 'node:fs';
import {
  projectRelativePath,
  resolveFileToolPath,
} from '../../shared/file-path.ts';
import { readFileIfExists } from '../../shared/read-file.ts';
import {
  GUIDELINE_SKILL_PATH,
  type LanguageGuide,
  languageGuideEntryFor,
  LOCAL_GUIDELINES_PATHS,
  LOCAL_LANGUAGES_DIRS,
} from './catalog.ts';

export interface GuidelinesToolResult {
  readonly content: { readonly type: 'text'; readonly text: string }[];
  readonly details: { readonly paths: readonly string[] };
}

export interface GuidelinesLoadOptions {
  readonly loadedPaths?: ReadonlySet<string>;
  readonly force?: boolean;
  readonly cwd?: string;
  readonly trustedProject?: boolean;
  readonly readDocument?: (path: string) => string;
  readonly readLocalDocument?: (relativePath: string) => string | undefined;
}

export function executeGuidelines(
  target: string | readonly string[],
  {
    loadedPaths = new Set(),
    force = false,
    cwd,
    trustedProject = true,
    readDocument = (path) => readFileSync(path, 'utf8'),
    readLocalDocument,
  }: GuidelinesLoadOptions = {},
): GuidelinesToolResult {
  const targets = normalizeTargets(target);
  const guides = uniqueLanguageGuides(targets);
  const effectiveLoaded = force ? new Set<string>() : loadedPaths;

  const includeSkill = !effectiveLoaded.has(GUIDELINE_SKILL_PATH);
  const missingGuides = guides.filter((guide) => !effectiveLoaded.has(guide.path));
  const paths = [
    ...(includeSkill ? [GUIDELINE_SKILL_PATH] : []),
    ...missingGuides.map((guide) => guide.path),
  ];

  if (paths.length === 0) {
    return {
      content: [
        {
          type: 'text',
          text: 'The required complete guidelines are already loaded in this run.',
        },
      ],
      details: { paths },
    };
  }

  const content = paths.map((documentPath) => {
    const text = readDocument(documentPath);
    if (text.trim().length === 0) {
      throw new Error(`Empty guidelines document: ${documentPath}`);
    }
    return { type: 'text' as const, text };
  });

  if (trustedProject) {
    const localReader =
      readLocalDocument ?? (cwd === undefined ? undefined : createLocalReader(cwd));
    if (localReader !== undefined) {
      appendLocalSections({
        content,
        localReader,
        includeSkill,
        guides: missingGuides,
      });
    }
  }

  return { content, details: { paths } };
}

function normalizeTargets(target: string | readonly string[]): string[] {
  const raw = typeof target === 'string' ? [target] : [...target];
  return raw.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function uniqueLanguageGuides(targets: readonly string[]): LanguageGuide[] {
  const seen = new Set<string>();
  const guides: LanguageGuide[] = [];
  for (const targetPath of targets) {
    const guide = languageGuideEntryFor(targetPath);
    if (guide === undefined || seen.has(guide.path)) {
      continue;
    }
    seen.add(guide.path);
    guides.push(guide);
  }
  return guides;
}

function createLocalReader(
  cwd: string,
): (relativePath: string) => string | undefined {
  return (relativePath: string) => {
    const absolute = resolveFileToolPath(cwd, relativePath);
    if (absolute === undefined) {
      return undefined;
    }
    if (projectRelativePath(cwd, absolute) === undefined) {
      return undefined;
    }
    return readFileIfExists(absolute);
  };
}

function firstLocalContent(
  localReader: (relativePath: string) => string | undefined,
  candidates: readonly string[],
): string | undefined {
  for (const candidate of candidates) {
    const content = localReader(candidate);
    if (content !== undefined && content.trim().length > 0) {
      return content.trim();
    }
  }
  return undefined;
}

function appendLocalSections({
  content,
  localReader,
  includeSkill,
  guides,
}: {
  readonly content: { readonly type: 'text'; readonly text: string }[];
  readonly localReader: (relativePath: string) => string | undefined;
  readonly includeSkill: boolean;
  readonly guides: readonly LanguageGuide[];
}): void {
  if (includeSkill) {
    const projectGuide = firstLocalContent(localReader, LOCAL_GUIDELINES_PATHS);
    if (projectGuide !== undefined) {
      content.push({
        type: 'text',
        text: `## Project guidelines\n\n${projectGuide}`,
      });
    }
  }
  for (const guide of guides) {
    const localLanguage = firstLocalContent(
      localReader,
      LOCAL_LANGUAGES_DIRS.map((dir) => `${dir}/${guide.fileName}`),
    );
    if (localLanguage !== undefined) {
      const label = guide.fileName.replace(/\.md$/, '');
      content.push({
        type: 'text',
        text: `## Project ${label} guidelines\n\n${localLanguage}`,
      });
    }
  }
}
