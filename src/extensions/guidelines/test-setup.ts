import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT_FILE = {
  packageJson: 'package.json',
  pyproject: 'pyproject.toml',
  setupPy: 'setup.py',
  pytestIni: 'pytest.ini',
  goMod: 'go.mod',
  cargoToml: 'Cargo.toml',
  composerJson: 'composer.json',
  pomXml: 'pom.xml',
  buildGradle: 'build.gradle',
  buildGradleKts: 'build.gradle.kts',
} as const;

export function hasTestSetup(cwd: string): boolean {
  if (hasPackageTestScript(cwd)) {
    return true;
  }
  if (
    existsSync(join(cwd, PROJECT_FILE.pyproject)) ||
    existsSync(join(cwd, PROJECT_FILE.setupPy)) ||
    existsSync(join(cwd, PROJECT_FILE.pytestIni))
  ) {
    return true;
  }
  if (
    existsSync(join(cwd, PROJECT_FILE.goMod)) ||
    existsSync(join(cwd, PROJECT_FILE.cargoToml)) ||
    existsSync(join(cwd, PROJECT_FILE.pomXml)) ||
    existsSync(join(cwd, PROJECT_FILE.buildGradle)) ||
    existsSync(join(cwd, PROJECT_FILE.buildGradleKts))
  ) {
    return true;
  }
  return hasComposerTestScript(cwd);
}

function hasPackageTestScript(cwd: string): boolean {
  const scripts = readJsonScripts(join(cwd, PROJECT_FILE.packageJson));
  return typeof scripts?.test === 'string';
}

function hasComposerTestScript(cwd: string): boolean {
  const scripts = readJsonScripts(join(cwd, PROJECT_FILE.composerJson));
  return typeof scripts?.test === 'string' || Array.isArray(scripts?.test);
}

function readJsonScripts(
  filePath: string,
): Record<string, unknown> | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  try {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('scripts' in parsed)
    ) {
      return undefined;
    }
    const scripts = (parsed as { readonly scripts: unknown }).scripts;
    if (typeof scripts !== 'object' || scripts === null) {
      return undefined;
    }
    return scripts as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
