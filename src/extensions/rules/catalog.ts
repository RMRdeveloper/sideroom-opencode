import { LANGUAGE, type LanguageId } from '../../shared/language.ts';

export const SEVERITY = {
  block: 'block',
  warn: 'warn',
  hint: 'hint',
} as const;

export type RuleId =
  | 'braced-conditionals'
  | 'explicit-any'
  | 'explicit-error-handling'
  | 'clear-names'
  | 'comments'
  | 'debug-artifacts'
  | 'suppressed-type-errors'
  | 'focused-tests';

export type RuleSeverity = (typeof SEVERITY)[keyof typeof SEVERITY];

export const RULE_SEVERITY: Readonly<Record<RuleId, RuleSeverity>> = {
  'braced-conditionals': SEVERITY.block,
  'explicit-any': SEVERITY.block,
  'explicit-error-handling': SEVERITY.block,
  'clear-names': SEVERITY.hint,
  comments: SEVERITY.warn,
  'debug-artifacts': SEVERITY.warn,
  'suppressed-type-errors': SEVERITY.warn,
  'focused-tests': SEVERITY.warn,
};

export const ALL_RULE_IDS = Object.keys(RULE_SEVERITY) as RuleId[];

export const RULE_LABEL: Readonly<Record<RuleId, string>> = {
  'braced-conditionals': 'Braced conditionals',
  'explicit-any': 'Explicit any',
  'explicit-error-handling': 'Explicit error handling',
  'clear-names': 'Clear names',
  comments: 'Comments',
  'debug-artifacts': 'Debug artifacts',
  'suppressed-type-errors': 'Suppressed type errors',
  'focused-tests': 'Focused tests',
};

export function supportsBracedConditionals(language: LanguageId): boolean {
  return language !== LANGUAGE.python && language !== LANGUAGE.generic;
}

export function supportsExplicitAny(language: LanguageId): boolean {
  return language === LANGUAGE.typescript;
}
