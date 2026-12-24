import type { RuleId, RuleSeverity } from './catalog.ts';

export interface RuleViolation {
  readonly ruleId: RuleId;
  readonly severity: RuleSeverity;
  readonly message: string;
  readonly line: number;
}

export function formatBlockReason(
  path: string,
  violations: readonly RuleViolation[],
): string {
  return [
    `Blocked ${path}: Sideroom rules reject these added lines.`,
    ...violations.map((item) => `- ${item.message}`),
    'Fix them and save again.',
  ].join('\n');
}

export function formatWarnings(
  path: string,
  violations: readonly RuleViolation[],
): string {
  return [
    `Sideroom rules found these in ${path}:`,
    ...violations.map((item) => `- ${item.message}`),
  ].join('\n');
}
