import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LANGUAGE, type LanguageId } from '../../shared/language.ts';
import {
  ALL_RULE_IDS,
  RULE_LABEL,
  RULE_SEVERITY,
  SEVERITY,
  supportsBracedConditionals,
  supportsExplicitAny,
} from './catalog.ts';

describe('rule catalog metadata', () => {
  it('maps every rule id to its severity and label', () => {
    assert.deepEqual(SEVERITY, { block: 'block', warn: 'warn', hint: 'hint' });
    assert.deepEqual(ALL_RULE_IDS, [
      'braced-conditionals',
      'explicit-any',
      'explicit-error-handling',
      'clear-names',
      'comments',
      'debug-artifacts',
      'suppressed-type-errors',
      'focused-tests',
    ]);
    assert.deepEqual(RULE_SEVERITY, {
      'braced-conditionals': 'block',
      'explicit-any': 'block',
      'explicit-error-handling': 'block',
      'clear-names': 'hint',
      comments: 'warn',
      'debug-artifacts': 'warn',
      'suppressed-type-errors': 'warn',
      'focused-tests': 'warn',
    });
    assert.deepEqual(RULE_LABEL, {
      'braced-conditionals': 'Braced conditionals',
      'explicit-any': 'Explicit any',
      'explicit-error-handling': 'Explicit error handling',
      'clear-names': 'Clear names',
      comments: 'Comments',
      'debug-artifacts': 'Debug artifacts',
      'suppressed-type-errors': 'Suppressed type errors',
      'focused-tests': 'Focused tests',
    });
  });

  it('limits braced conditionals and explicit any by language support', () => {
    const languages = Object.values(LANGUAGE) as LanguageId[];
    for (const language of languages) {
      assert.equal(
        supportsBracedConditionals(language),
        language !== 'python' && language !== 'generic',
        language,
      );
      assert.equal(
        supportsExplicitAny(language),
        language === 'typescript',
        language,
      );
    }
  });
});
