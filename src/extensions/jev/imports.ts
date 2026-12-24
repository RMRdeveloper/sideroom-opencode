import { extname, posix } from 'node:path';
import { LANGUAGE, languageForPath } from '../../shared/language.ts';
import type { PathAlias } from './aliases.ts';

const IMPORT_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.php',
  '.java',
] as const;

const IMPORT_INDEX_STEMS = ['/index', '/mod', '/__init__'] as const;

const RELATIVE_IMPORT_PATTERNS: readonly RegExp[] = [
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|[^\n;]+)\s*from\s*['"](\.[^'"]+)['"]/gmu,
  /^[ \t]*import\s*['"](\.[^'"]+)['"]/gmu,
  /^[ \t]*(?:(?:const|let|var)\s+[\w{} ,]+\s*=\s*)?require\s*\(\s*['"](\.[^'"]+)['"]/gmu,
];

const SPECIFIER_IMPORT_PATTERNS: readonly RegExp[] = [
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|[^\n;]+)\s*from\s*['"]([^.'"][^'"]*)['"]/gmu,
  /^[ \t]*import\s*['"]([^.'"][^'"]*)['"]/gmu,
  /^[ \t]*(?:(?:const|let|var)\s+[\w{} ,]+\s*=\s*)?require\s*\(\s*['"]([^.'"][^'"]*)['"]/gmu,
];

const COMMENT_LINE = /\/\*[\s\S]*?\*\/|^[ \t]*\/\/[^\n]*$/gmu;
const PYTHON_RELATIVE_IMPORT = /^[ \t]*from\s+(\.+)([\w.]*)\s+import\b/gmu;
const RUST_USE = /^[ \t]*(?:pub\s+)?(?:use|mod)\s+(crate::)?([\w:]+)\s*[;{]/gmu;
const PHP_INCLUDE =
  /^[ \t]*(?:require|include)(?:_once)?\s*(?:\(?\s*__DIR__\s*\.\s*)?['"](\.[^'"]+|\/[^'"]+)['"]/gmu;
const JAVA_IMPORT = /^[ \t]*import\s+(?:static\s+)?([\w.]+)\s*;/gmu;
const GO_IMPORT = /^[ \t]*import\s*(?:\(([^)]*)\)|"([^"\n]+)")/gmu;
const GO_QUOTED_PATH = /"([^"\n]+)"/gu;
const RUST_SOURCE_ROOT = 'src';

export type ModuleImports = ReadonlySet<string>;

export interface ModuleImportInput {
  readonly path: string;
  readonly body: string;
  readonly aliases?: readonly PathAlias[];
}

export function collectModuleImports({
  path,
  body,
  aliases = [],
}: ModuleImportInput): ModuleImports {
  const names = new Set<string>();
  const language = languageForPath(path);
  const code = body.replace(COMMENT_LINE, '');
  if (language === LANGUAGE.typescript || language === LANGUAGE.javascript) {
    addRelativeImports({ code, path, names });
    if (aliases.length > 0) {
      addAliasedImports({ code, names, aliases });
    }
  }
  if (language === LANGUAGE.python) {
    addPythonImports({ code, path, names });
  }
  if (language === LANGUAGE.rust) {
    addRustImports({ code, path, names });
  }
  if (language === LANGUAGE.php) {
    addPhpImports({ code, path, names });
  }
  if (language === LANGUAGE.java) {
    addJavaImports({ code, names });
  }
  if (language === LANGUAGE.go) {
    addGoImports({ code, names });
  }
  return names;
}

export function importsTarget(
  imports: ModuleImports,
  candidatePath: string,
): boolean {
  const target = modulePath(candidatePath);
  if (imports.has(target)) {
    return true;
  }
  for (const name of imports) {
    if (candidatePath.endsWith('.java') && target.endsWith(`/${name}`)) {
      return true;
    }
    if (candidatePath.endsWith('.go') && isGoPackageOf(name, candidatePath)) {
      return true;
    }
  }
  return false;
}

export function importProbePaths(name: string): readonly string[] {
  if (IMPORT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return [name];
  }
  const paths: string[] = [];
  for (const extension of IMPORT_EXTENSIONS) {
    paths.push(`${name}${extension}`);
  }
  for (const extension of IMPORT_EXTENSIONS) {
    for (const stem of IMPORT_INDEX_STEMS) {
      paths.push(`${name}${stem}${extension}`);
    }
  }
  return paths;
}

function addRelativeImports({
  code,
  path,
  names,
}: {
  readonly code: string;
  readonly path: string;
  readonly names: Set<string>;
}): void {
  for (const pattern of RELATIVE_IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier) {
        names.add(
          modulePath(
            posix.normalize(posix.join(posix.dirname(path), specifier)),
          ),
        );
      }
    }
  }
}

function addAliasedImports({
  code,
  names,
  aliases,
}: {
  readonly code: string;
  readonly names: Set<string>;
  readonly aliases: readonly PathAlias[];
}): void {
  for (const pattern of SPECIFIER_IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (!specifier) {
        continue;
      }
      for (const target of resolveAliasedSpecifier(specifier, aliases)) {
        names.add(target);
      }
    }
  }
}

function addPythonImports({
  code,
  path,
  names,
}: {
  readonly code: string;
  readonly path: string;
  readonly names: Set<string>;
}): void {
  for (const match of code.matchAll(PYTHON_RELATIVE_IMPORT)) {
    const dots = match[1]?.length ?? 0;
    const specifier = match[2]?.replaceAll('.', '/') ?? '';
    const parent = posix.resolve(
      '/',
      posix.dirname(path),
      ...Array(dots - 1).fill('..'),
    );
    names.add(modulePath(posix.join(parent.slice(1), specifier)));
  }
}

function addRustImports({
  code,
  path,
  names,
}: {
  readonly code: string;
  readonly path: string;
  readonly names: Set<string>;
}): void {
  const sourceRoot = rustSourceRoot(path);
  for (const match of code.matchAll(RUST_USE)) {
    const specifier = match[2]?.replaceAll('::', '/');
    if (specifier) {
      const from = match[1] ? sourceRoot : posix.dirname(path);
      names.add(modulePath(posix.join(from, specifier)));
    }
  }
}

function addPhpImports({
  code,
  path,
  names,
}: {
  readonly code: string;
  readonly path: string;
  readonly names: Set<string>;
}): void {
  for (const match of code.matchAll(PHP_INCLUDE)) {
    const specifier = match[1];
    if (specifier) {
      names.add(
        modulePath(posix.normalize(posix.join(posix.dirname(path), specifier))),
      );
    }
  }
}

function addJavaImports({
  code,
  names,
}: {
  readonly code: string;
  readonly names: Set<string>;
}): void {
  for (const match of code.matchAll(JAVA_IMPORT)) {
    const specifier = match[1]?.replaceAll('.', '/');
    if (specifier) {
      names.add(specifier);
    }
  }
}

function addGoImports({
  code,
  names,
}: {
  readonly code: string;
  readonly names: Set<string>;
}): void {
  for (const declaration of code.matchAll(GO_IMPORT)) {
    const quoted = declaration[1] ?? `"${declaration[2] ?? ''}"`;
    for (const match of quoted.matchAll(GO_QUOTED_PATH)) {
      if (match[1]) {
        names.add(match[1]);
      }
    }
  }
}

function rustSourceRoot(path: string): string {
  if (path.startsWith(`${RUST_SOURCE_ROOT}/`)) {
    return RUST_SOURCE_ROOT;
  }
  const nested = path.indexOf(`/${RUST_SOURCE_ROOT}/`);
  if (nested === -1) {
    return posix.dirname(path);
  }
  return path.slice(0, nested + RUST_SOURCE_ROOT.length + 1);
}

function isGoPackageOf(name: string, candidatePath: string): boolean {
  const packageParts = name.split('/');
  if (packageParts.length < 2) {
    return false;
  }
  const packageSuffix = packageParts.slice(-2).join('/');
  return posix.dirname(candidatePath).endsWith(`/${packageSuffix}`);
}

function resolveAliasedSpecifier(
  specifier: string,
  aliases: readonly PathAlias[],
): string[] {
  const resolved: string[] = [];
  for (const alias of aliases) {
    if (!alias.wildcard) {
      if (specifier === alias.prefix) {
        for (const target of alias.targets) {
          resolved.push(modulePath(posix.normalize(target)));
        }
      }
      continue;
    }
    if (
      specifier.length >= alias.prefix.length + alias.suffix.length &&
      specifier.startsWith(alias.prefix) &&
      specifier.endsWith(alias.suffix)
    ) {
      const captured = specifier.slice(
        alias.prefix.length,
        specifier.length - alias.suffix.length,
      );
      for (const target of alias.targets) {
        resolved.push(
          modulePath(posix.normalize(target.replace('*', captured))),
        );
      }
    }
  }
  return resolved;
}

function modulePath(path: string): string {
  const extension = extname(path);
  const withoutExtension = extension ? path.slice(0, -extension.length) : path;
  return withoutExtension.endsWith('/index')
    ? withoutExtension.slice(0, -'/index'.length)
    : withoutExtension;
}
