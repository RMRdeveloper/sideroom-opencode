import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
);

export const PACKAGED_SKILLS_DIR = join(PACKAGE_ROOT, 'skills');

export function resolveSideroomConfigDir(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.SIDEROOM_CONFIG_DIR?.trim();
  if (override !== undefined && override.length > 0) {
    return resolve(override);
  }
  const opencodeConfigDir = env.OPENCODE_CONFIG_DIR?.trim();
  if (opencodeConfigDir !== undefined && opencodeConfigDir.length > 0) {
    return join(resolve(opencodeConfigDir), 'sideroom');
  }
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome !== undefined && xdgConfigHome.length > 0) {
    return join(resolve(xdgConfigHome), 'opencode', 'sideroom');
  }
  return join(homedir(), '.config', 'opencode', 'sideroom');
}
