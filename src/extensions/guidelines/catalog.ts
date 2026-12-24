import { join } from 'node:path';
import { PACKAGE_ROOT } from '../../shared/paths.ts';

const LANGUAGE_GUIDE_DIRECTORY = join(
  PACKAGE_ROOT,
  'skills/sideroom-guidelines/references/languages',
);

export const GUIDELINES_TOOL_NAME = 'sideroom_guidelines';
export const LOCAL_GUIDELINES_PATHS = [
  '.opencode/sideroom/guidelines.md',
  '.pi/sideroom/guidelines.md',
] as const;
export const LOCAL_LANGUAGES_DIRS = [
  '.opencode/sideroom/languages',
  '.pi/sideroom/languages',
] as const;

export const GUIDELINE_SKILL_PATH = join(
  PACKAGE_ROOT,
  'skills/sideroom-guidelines/SKILL.md',
);

export interface LanguageGuide {
  readonly extensions: readonly string[];
  readonly fileName: string;
  readonly path: string;
}

export const LANGUAGE_GUIDES: readonly LanguageGuide[] = [
  languageGuide('go.md', ['.go']),
  languageGuide('java.md', ['.java']),
  languageGuide('javascript.md', ['.js', '.jsx', '.mjs', '.cjs']),
  languageGuide('php-laravel.md', ['.php']),
  languageGuide('python.md', ['.py', '.pyi']),
  languageGuide('rust.md', ['.rs']),
  languageGuide('typescript.md', ['.ts', '.tsx', '.mts', '.cts']),
];

export const LANGUAGE_GUIDE_FILES: readonly string[] = LANGUAGE_GUIDES.map(
  ({ fileName }) => fileName,
);

export const LANGUAGE_TARGET_LABELS: readonly string[] = LANGUAGE_GUIDES.map(
  ({ extensions }) => extensions.join('/'),
);

export function languageGuideEntryFor(
  path: string,
): LanguageGuide | undefined {
  const normalizedPath = path.replaceAll('\\', '/').toLowerCase();
  return LANGUAGE_GUIDES.find(({ extensions }) =>
    extensions.some((extension) => normalizedPath.endsWith(extension)),
  );
}

export function languageGuideFor(path: string): string | undefined {
  return languageGuideEntryFor(path)?.path;
}

function languageGuide(
  fileName: string,
  extensions: readonly string[],
): LanguageGuide {
  return {
    extensions,
    fileName,
    path: join(LANGUAGE_GUIDE_DIRECTORY, fileName),
  };
}
