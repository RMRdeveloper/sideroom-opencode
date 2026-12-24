import { createHash } from 'node:crypto';
import {
  readRawConfigObject,
  SIDEROOM_CONFIG_FILE,
  sideroomConfigPath,
  updateRawConfigObject,
} from '../../shared/config.ts';

export const JEV_KEY_ENV_VAR = 'TYPESAFE_API_KEY';
export { SIDEROOM_CONFIG_FILE };

const JEV_API_KEY_FIELD = 'jevApiKey';

export interface JevKeySource {
  readonly key: string;
  readonly origin: 'environment' | 'config';
}

export function configPathFor(agentDirectory: string): string {
  return sideroomConfigPath(agentDirectory);
}

export function keyFingerprint(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex');
}

export function resolveApiKey(
  environment: Readonly<Record<string, string | undefined>>,
  configPath: string,
): JevKeySource | undefined {
  const fromEnvironment = environment[JEV_KEY_ENV_VAR]?.trim();
  if (fromEnvironment !== undefined && fromEnvironment.length > 0) {
    return { key: fromEnvironment, origin: 'environment' };
  }
  const stored = readStoredKey(configPath);
  if (stored === undefined) {
    return undefined;
  }
  return { key: stored, origin: 'config' };
}

export function readStoredKey(configPath: string): string | undefined {
  const parsed = readRawConfigObject(configPath);
  if (parsed === undefined) {
    return undefined;
  }
  const stored = parsed[JEV_API_KEY_FIELD];
  if (typeof stored !== 'string') {
    return undefined;
  }
  const trimmed = stored.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function storeApiKey(configPath: string, apiKey: string): void {
  updateRawConfigObject(configPath, (current) => ({
    ...current,
    [JEV_API_KEY_FIELD]: apiKey,
  }));
}

export function clearStoredKey(configPath: string): void {
  updateRawConfigObject(configPath, (current) => {
    const next = { ...current };
    delete next[JEV_API_KEY_FIELD];
    return next;
  });
}
