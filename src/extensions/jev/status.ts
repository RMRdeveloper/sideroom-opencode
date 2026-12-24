export interface JevStatusSnapshot {
  readonly status: string;
  readonly model: string;
  readonly calls: number;
  readonly origin: 'environment' | 'config' | null;
  readonly cutoff: number;
  readonly gate: number;
  readonly mutedRules: readonly string[];
}

export type JevCommandInput =
  | { readonly kind: 'status' }
  | { readonly kind: 'help' }
  | { readonly kind: 'unknown'; readonly verb: string };

export const JEV_COMMAND_NAME = 'jev';
const STATUS_VERB = 'status';
const HELP_VERB = 'help';
const KEY_ENV = 'TYPESAFE_API_KEY';

export function parseJevCommand(rawInput: string): JevCommandInput {
  const verb = rawInput.trim();
  if (verb === '' || verb === STATUS_VERB) {
    return { kind: 'status' };
  }
  if (verb === HELP_VERB) {
    return { kind: 'help' };
  }
  return { kind: 'unknown', verb };
}

export function formatJevCommandHelp(): string {
  return [
    'Jev review control',
    `/${JEV_COMMAND_NAME} ${STATUS_VERB}  configuration, key source, model and call counters`,
    `/${JEV_COMMAND_NAME} ${HELP_VERB}    this message`,
    `The key comes from ${KEY_ENV} or from the stored credential in sideroom.json.`,
  ].join('\n');
}

export function formatJevStatusReport(snapshot: JevStatusSnapshot): string {
  const keySource =
    snapshot.origin === 'environment'
      ? `environment (${KEY_ENV})`
      : snapshot.origin === 'config'
        ? 'sideroom.json'
        : 'missing';
  const muted =
    snapshot.mutedRules.length === 0
      ? 'none'
      : snapshot.mutedRules.join(', ');
  const lines = [
    'Jev review',
    `key source: ${keySource}`,
    `model: ${snapshot.model}`,
    `status: ${snapshot.status}`,
    `calls: ${String(snapshot.calls)}`,
    `cutoff: ${String(snapshot.cutoff)}`,
    `gate: ${String(snapshot.gate)}`,
    `muted rules: ${muted}`,
  ];
  const hint = hintForStatus(snapshot.status);
  return hint === undefined ? lines.join('\n') : `${lines.join('\n')}\n${hint}`;
}

function hintForStatus(status: string): string | undefined {
  if (status === 'noKey') {
    return `hint: store a key with F10 or export ${KEY_ENV}`;
  }
  if (status === 'auth') {
    return 'hint: the configured key was rejected; store a valid key with F10';
  }
  if (status === 'quota') {
    return 'hint: quota exhausted; top up and use F10 to retry';
  }
  if (status === 'rateLimited') {
    return 'hint: paused until the next user prompt';
  }
  if (status === 'unavailable') {
    return 'hint: requests failed repeatedly; use F10 to retry';
  }
  return undefined;
}
