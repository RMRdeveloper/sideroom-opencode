import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  loadSideroomConfig,
  loadSideroomSettings,
  normalizeSideroomSettings,
  readRawConfigObject,
  sideroomConfigPath,
  updateRawConfigObject,
} from './config.ts';

function withTempDir(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'sideroom-config-'));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('returns zero-config defaults when sideroom.json is absent', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    const settings = loadSideroomSettings(configPath);
    assert.deepEqual(settings, {
      guidelines: { ttlTurns: 0, gateUnrecognized: false },
      review: {
        maxPasses: 2,
        skipWhenVerified: true,
        nonTrivialSourceLines: 15,
        unreviewedDiffLines: 80,
        unreviewedDiffFiles: 3,
        subagents: 'once',
      },
      rules: {
        blocking: [
          'braced-conditionals',
          'explicit-any',
          'explicit-error-handling',
        ],
        notes: [
          'comments',
          'debug-artifacts',
          'suppressed-type-errors',
          'focused-tests',
        ],
        hints: ['clear-names'],
        degradeAfter: 3,
        resetAfter: 5,
      },
      jev: {
        endpoint: 'https://api.typesafe.ai/v1/systemone',
        model: 'jev-latest',
        cutoff: 0.8,
        gate: 0.6,
        maxNotes: 3,
        timeoutMs: 3_000,
        maxRelatedFiles: 4,
        scanForConsumers: false,
        reviewQuestions: false,
        reviewWorkflows: true,
        reviewPlans: true,
        concurrency: 2,
        calibrate: false,
      },
    });
    assert.deepEqual(normalizeSideroomSettings(null), {
      settings: DEFAULT_SIDEROOM_SETTINGS,
      warnings: [],
    });
    assert.deepEqual(normalizeSideroomSettings(undefined), {
      settings: DEFAULT_SIDEROOM_SETTINGS,
      warnings: [],
    });
  });
});

test('applies valid overrides from sideroom.json while preserving defaults for omitted fields', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    writeFileSync(
      configPath,
      JSON.stringify({
        jevApiKey: 'secret-key',
        guidelines: { ttlTurns: 3 },
        review: {
          maxPasses: 1,
          skipWhenVerified: false,
          nonTrivialSourceLines: 40,
          unreviewedDiffLines: 200,
          unreviewedDiffFiles: 6,
        },
        jev: {
          endpoint: 'https://jev.example.test/v1/systemone',
          model: 'jev-2026-05',
          cutoff: 0.75,
          gate: 0.55,
          maxNotes: 5,
          timeoutMs: 4500,
          maxRelatedFiles: 2,
          scanForConsumers: true,
          reviewQuestions: true,
          concurrency: 4,
          calibrate: true,
        },
      }),
    );

    assert.deepEqual(loadSideroomSettings(configPath), {
      guidelines: { ttlTurns: 3, gateUnrecognized: false },
      review: {
        maxPasses: 1,
        skipWhenVerified: false,
        nonTrivialSourceLines: 40,
        unreviewedDiffLines: 200,
        unreviewedDiffFiles: 6,
        subagents: 'once',
      },
      rules: {
        blocking: [
          'braced-conditionals',
          'explicit-any',
          'explicit-error-handling',
        ],
        notes: [
          'comments',
          'debug-artifacts',
          'suppressed-type-errors',
          'focused-tests',
        ],
        hints: ['clear-names'],
        degradeAfter: 3,
        resetAfter: 5,
      },
      jev: {
        endpoint: 'https://jev.example.test/v1/systemone',
        model: 'jev-2026-05',
        cutoff: 0.75,
        gate: 0.55,
        maxNotes: 5,
        timeoutMs: 4500,
        maxRelatedFiles: 2,
        scanForConsumers: true,
        reviewQuestions: true,
        reviewWorkflows: true,
        reviewPlans: true,
        concurrency: 4,
        calibrate: true,
      },
    });
  });
});

test('falls back to defaults and reports warnings for invalid override types', () => {
  const normalized = normalizeSideroomSettings({
    guidelines: { ttlTurns: -1 },
    review: {
      maxPasses: -1,
      skipWhenVerified: 'yes',
      nonTrivialSourceLines: 1.5,
      unreviewedDiffLines: -3,
      unreviewedDiffFiles: 'many',
    },
    jev: {
      endpoint: 'ftp://invalid.example.test',
      model: '   ',
      cutoff: 1.5,
      gate: -0.1,
      maxNotes: -2,
      timeoutMs: 0,
      maxRelatedFiles: 1.5,
      scanForConsumers: 1,
      reviewQuestions: 'no',
      concurrency: 9,
      calibrate: null,
    },
  });

  assert.deepEqual(normalized.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.equal(normalized.warnings.length, 17);
});

test('handles non-object root and non-object sections safely', () => {
  const badRoot = normalizeSideroomSettings(['not', 'an', 'object']);
  assert.deepEqual(badRoot.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.deepEqual(badRoot.warnings, ['sideroom.json root must be a JSON object']);

  const badSections = normalizeSideroomSettings({
    guidelines: 'bad',
    review: 42,
    jev: [],
  });
  assert.deepEqual(badSections.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.equal(badSections.warnings.length, 3);
});

test('updateRawConfigObject merges keys, keeps 0600 permissions, and removes empty file', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(join(directory, 'agent'));
    updateRawConfigObject(configPath, (current) => ({
      ...current,
      review: { maxPasses: 3 },
    }));
    updateRawConfigObject(configPath, (current) => ({
      ...current,
      jevApiKey: 'ts-key',
    }));

    assert.deepEqual(readRawConfigObject(configPath), {
      review: { maxPasses: 3 },
      jevApiKey: 'ts-key',
    });
    if (process.platform !== 'win32') {
      assert.equal(statSync(configPath).mode & 0o777, 0o600);
    }

    updateRawConfigObject(configPath, (current) => {
      const next = { ...current };
      delete next.jevApiKey;
      return next;
    });
    assert.deepEqual(readRawConfigObject(configPath), {
      review: { maxPasses: 3 },
    });

    updateRawConfigObject(configPath, () => ({}));
    assert.equal(existsSync(configPath), false);
  });
});

test('returns defaults when sideroom.json has invalid JSON or cannot be read', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    writeFileSync(configPath, '{broken json');
    assert.deepEqual(loadSideroomSettings(configPath), DEFAULT_SIDEROOM_SETTINGS);

    assert.deepEqual(loadSideroomSettings(directory), DEFAULT_SIDEROOM_SETTINGS);
    assert.throws(() => readRawConfigObject(directory));
  });
});

test('validates malformed URLs, empty endpoints, and null sections with warnings', () => {
  const invalidUrl = normalizeSideroomSettings({
    guidelines: null,
    review: null,
    jev: { endpoint: 'not a url' },
  });
  assert.deepEqual(invalidUrl.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.deepEqual(invalidUrl.warnings, [
    'jev.endpoint must be a valid http or https URL',
  ]);

  const emptyUrl = normalizeSideroomSettings({
    jev: { endpoint: '   ' },
  });
  assert.deepEqual(emptyUrl.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.deepEqual(emptyUrl.warnings, [
    'jev.endpoint must be a valid http or https URL',
  ]);

  const httpUrl = normalizeSideroomSettings({
    jev: { endpoint: '  http://localhost:8080/v1/systemone  ' },
  });
  assert.equal(httpUrl.settings.jev.endpoint, 'http://localhost:8080/v1/systemone');
  assert.deepEqual(httpUrl.warnings, []);
});

test('warns about unknown keys, invalid rules, duplicates, and merges plugin option overrides', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    writeFileSync(
      configPath,
      JSON.stringify({
        unknownTop: true,
        guidelines: { ttlTurns: 2, badGuideline: 1 },
        rules: {
          blocking: ['braced-conditionals', 'explicit-any'],
          notes: ['explicit-any', 'comments'],
          hints: ['bogus-rule'],
          degradeAfter: 4,
          resetAfter: 6,
          badRuleKey: true,
        },
        review: { maxPasses: 3 },
      }),
    );

    const loaded = loadSideroomConfig(configPath, {
      review: { maxPasses: 1 },
      bogusSection: {},
    });
    assert.equal(loaded.settings.guidelines.gateUnrecognized, false);
    assert.equal(loaded.settings.rules.degradeAfter, 4);
    assert.equal(loaded.settings.rules.resetAfter, 6);
    assert.deepEqual(loaded.settings.rules.blocking, [
      'braced-conditionals',
      'explicit-any',
    ]);
    assert.deepEqual(loaded.settings.rules.notes, ['comments']);
    assert.deepEqual(loaded.settings.rules.hints, ['clear-names']);
    assert.equal(loaded.settings.review.maxPasses, 1);
    assert.ok(loaded.warnings.includes('Unknown sideroom.json key: unknownTop'));
    assert.ok(loaded.warnings.includes('Unknown guidelines key: badGuideline'));
    assert.ok(loaded.warnings.includes('Unknown rules key: badRuleKey'));
    assert.ok(loaded.warnings.includes('Unknown sideroom.json key: bogusSection'));
    assert.ok(
      loaded.warnings.includes('Rule "explicit-any" is listed in more than one rules bucket; keeping the first assignment'),
    );
    assert.ok(
      loaded.warnings.some((warning) => warning.includes('rules.hints contains an unknown rule: bogus-rule')),
    );
    assert.equal(loadSideroomConfig(configPath, 'bad-options').warnings.includes('Plugin options must be a JSON object'), true);
  });
});

test('reports invalid JSON and unreadable config files as warnings instead of failing silently', () => {
  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    writeFileSync(configPath, '{broken json');
    const loaded = loadSideroomConfig(configPath, {
      guidelines: { gateUnrecognized: true },
    });
    assert.ok(loaded.warnings.includes('sideroom.json is not valid JSON'));
    assert.equal(loaded.settings.guidelines.gateUnrecognized, true);
    assert.equal(loaded.settings.rules.degradeAfter, DEFAULT_SIDEROOM_SETTINGS.rules.degradeAfter);
  });
});

test('normalizes every valid field and accepts boundary values', () => {
  const loaded = normalizeSideroomSettings({
    jevApiKey: 'secret',
    guidelines: { ttlTurns: 0, gateUnrecognized: true },
    review: {
      maxPasses: 1,
      skipWhenVerified: false,
      nonTrivialSourceLines: 0,
      unreviewedDiffLines: 0,
      unreviewedDiffFiles: 0,
      subagents: 'inherit',
    },
    rules: {
      blocking: ['explicit-any'],
      notes: ['comments', 'debug-artifacts', 'suppressed-type-errors'],
      hints: ['clear-names', 'focused-tests'],
      degradeAfter: 1,
      resetAfter: 1,
    },
    jev: {
      endpoint: '  https://example.com/v1/systemone  ',
      model: '  jev-trimmed  ',
      cutoff: 0,
      gate: 1,
      maxNotes: 0,
      timeoutMs: 1,
      maxRelatedFiles: 0,
      scanForConsumers: true,
      calibrate: true,
      reviewQuestions: true,
      reviewWorkflows: false,
      reviewPlans: false,
      concurrency: 4,
    },
  });
  assert.deepEqual(loaded.warnings, []);
  assert.deepEqual(loaded.settings, {
    guidelines: { ttlTurns: 0, gateUnrecognized: true },
    review: {
      maxPasses: 1,
      skipWhenVerified: false,
      nonTrivialSourceLines: 0,
      unreviewedDiffLines: 0,
      unreviewedDiffFiles: 0,
      subagents: 'inherit',
    },
    rules: {
      blocking: ['explicit-any'],
      notes: ['comments', 'debug-artifacts', 'suppressed-type-errors'],
      hints: ['clear-names', 'focused-tests'],
      degradeAfter: 1,
      resetAfter: 1,
    },
    jev: {
      endpoint: 'https://example.com/v1/systemone',
      model: 'jev-trimmed',
      cutoff: 0,
      gate: 1,
      maxNotes: 0,
      timeoutMs: 1,
      maxRelatedFiles: 0,
      scanForConsumers: true,
      calibrate: true,
      reviewQuestions: true,
      reviewWorkflows: false,
      reviewPlans: false,
      concurrency: 4,
    },
  });

  for (const subagents of ['off', 'once', 'inherit'] as const) {
    const normalized = normalizeSideroomSettings({ review: { subagents } });
    assert.equal(normalized.settings.review.subagents, subagents);
    assert.deepEqual(normalized.warnings, []);
  }
  const minConcurrency = normalizeSideroomSettings({ jev: { concurrency: 1 } });
  assert.equal(minConcurrency.settings.jev.concurrency, 1);
  assert.deepEqual(minConcurrency.warnings, []);
  const edgeRatios = normalizeSideroomSettings({ jev: { cutoff: 1, gate: 0 } });
  assert.equal(edgeRatios.settings.jev.cutoff, 1);
  assert.equal(edgeRatios.settings.jev.gate, 0);
  assert.deepEqual(edgeRatios.warnings, []);
  const rulesDeduped = normalizeSideroomSettings({
    rules: {
      blocking: ['explicit-any', 'explicit-any', 'comments'],
      notes: ['comments', 'comments', 'debug-artifacts'],
      hints: ['comments', 'debug-artifacts', 'comments', 'clear-names'],
    },
  });
  assert.deepEqual(rulesDeduped.settings.rules.blocking, ['explicit-any', 'comments']);
  assert.deepEqual(rulesDeduped.settings.rules.notes, ['debug-artifacts']);
  assert.deepEqual(rulesDeduped.settings.rules.hints, ['clear-names']);
  assert.deepEqual(rulesDeduped.warnings, [
    'Rule "comments" is listed in more than one rules bucket; keeping the first assignment',
    'Rule "comments" is listed in more than one rules bucket; keeping the first assignment',
    'Rule "debug-artifacts" is listed in more than one rules bucket; keeping the first assignment',
  ]);
});

test('reports exact warnings for every invalid field in order', () => {
  const normalized = normalizeSideroomSettings({
    badTop: true,
    guidelines: { badGuideline: true, ttlTurns: 'bad', gateUnrecognized: 'bad' },
    review: {
      badReview: true,
      maxPasses: 'bad',
      skipWhenVerified: 'bad',
      nonTrivialSourceLines: 'bad',
      unreviewedDiffLines: 'bad',
      unreviewedDiffFiles: 'bad',
      subagents: 'sometimes',
    },
    rules: {
      badRules: true,
      blocking: 'not-a-list',
      notes: [123, 'comments'],
      hints: ['bogus'],
      degradeAfter: 'bad',
      resetAfter: 'bad',
    },
    jev: {
      badJev: true,
      endpoint: 42,
      model: 42,
      cutoff: 'bad',
      gate: 2,
      maxNotes: 'bad',
      timeoutMs: 'bad',
      maxRelatedFiles: 'bad',
      scanForConsumers: 'bad',
      calibrate: 'bad',
      reviewQuestions: 'bad',
      reviewWorkflows: 'bad',
      reviewPlans: 'bad',
      concurrency: 5,
    },
  });
  assert.deepEqual(normalized.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.deepEqual(normalized.warnings, [
    'Unknown sideroom.json key: badTop',
    'Unknown guidelines key: badGuideline',
    'Unknown review key: badReview',
    'Unknown rules key: badRules',
    'Unknown jev key: badJev',
    'rules.blocking must be a list of rule ids',
    'rules.notes contains an unknown rule: 123',
    'rules.hints contains an unknown rule: bogus',
    'guidelines.ttlTurns must be a non-negative integer',
    'guidelines.gateUnrecognized must be a boolean',
    'review.maxPasses must be a positive integer',
    'review.skipWhenVerified must be a boolean',
    'review.nonTrivialSourceLines must be a non-negative integer',
    'review.unreviewedDiffLines must be a non-negative integer',
    'review.unreviewedDiffFiles must be a non-negative integer',
    'review.subagents must be one of: off, once, inherit',
    'rules.degradeAfter must be a positive integer',
    'rules.resetAfter must be a positive integer',
    'jev.endpoint must be a valid http or https URL',
    'jev.model must be a non-empty string',
    'jev.cutoff must be a number between 0 and 1',
    'jev.gate must be a number between 0 and 1',
    'jev.maxNotes must be a non-negative integer',
    'jev.timeoutMs must be a positive integer',
    'jev.maxRelatedFiles must be a non-negative integer',
    'jev.scanForConsumers must be a boolean',
    'jev.calibrate must be a boolean',
    'jev.reviewQuestions must be a boolean',
    'jev.reviewWorkflows must be a boolean',
    'jev.reviewPlans must be a boolean',
    'jev.concurrency must be an integer between 1 and 4',
  ]);

  const invalidSections = normalizeSideroomSettings({
    guidelines: 'bad',
    review: 1,
    rules: [],
    jev: true,
  });
  assert.deepEqual(invalidSections.warnings, [
    'guidelines must be an object',
    'review must be an object',
    'rules must be an object',
    'jev must be an object',
  ]);
});

test('validates field types, boundaries, URLs, roots, and merges option objects', () => {
  const invalidTypes = normalizeSideroomSettings({
    guidelines: { gateUnrecognized: null },
    review: { subagents: 7 },
    rules: {
      blocking: [true],
      notes: [null],
      hints: [{}],
      degradeAfter: 0,
      resetAfter: 1.5,
    },
    jev: {
      endpoint: 'http://',
      model: true,
      cutoff: Number.NaN,
      gate: Number.POSITIVE_INFINITY,
      maxNotes: -1,
      timeoutMs: 0,
      maxRelatedFiles: 1.5,
      scanForConsumers: [],
      calibrate: 'true',
      reviewQuestions: 1,
      reviewWorkflows: null,
      reviewPlans: {},
      concurrency: 0,
    },
  });
  assert.deepEqual(invalidTypes.settings, DEFAULT_SIDEROOM_SETTINGS);
  assert.ok(invalidTypes.warnings.includes('rules.blocking contains an unknown rule: true'));
  assert.ok(invalidTypes.warnings.includes('rules.notes contains an unknown rule: null'));
  assert.ok(invalidTypes.warnings.includes('rules.hints contains an unknown rule: [object Object]'));
  assert.ok(invalidTypes.warnings.includes('review.subagents must be one of: off, once, inherit'));
  assert.ok(invalidTypes.warnings.includes('jev.concurrency must be an integer between 1 and 4'));
  assert.ok(invalidTypes.warnings.includes('jev.cutoff must be a number between 0 and 1'));
  assert.ok(invalidTypes.warnings.includes('jev.gate must be a number between 0 and 1'));
  assert.ok(invalidTypes.warnings.includes('review.subagents must be one of: off, once, inherit'));

  for (const endpoint of ['ftp://example.com/x', 'file:///tmp/x']) {
    const normalized = normalizeSideroomSettings({ jev: { endpoint } });
    assert.deepEqual(normalized.warnings, [
      'jev.endpoint must be a valid http or https URL',
    ]);
  }
  const badUrl = normalizeSideroomSettings({ jev: { endpoint: 'https://' } });
  assert.deepEqual(badUrl.warnings, [
    'jev.endpoint must be a valid http or https URL',
  ]);

  withTempDir((directory) => {
    const configPath = sideroomConfigPath(directory);
    writeFileSync(configPath, '[]');
    assert.equal(readRawConfigObject(configPath), undefined);
    assert.deepEqual(loadSideroomConfig(configPath), {
      settings: DEFAULT_SIDEROOM_SETTINGS,
      warnings: ['sideroom.json root must be a JSON object'],
    });

    writeFileSync(configPath, '{broken');
    assert.equal(readRawConfigObject(configPath), undefined);
    assert.deepEqual(loadSideroomConfig(configPath), {
      settings: DEFAULT_SIDEROOM_SETTINGS,
      warnings: ['sideroom.json is not valid JSON'],
    });

    const unreadable = loadSideroomConfig(directory);
    assert.equal(unreadable.warnings.length, 1);
    assert.match(unreadable.warnings[0] ?? '', /^Cannot read sideroom\.json:/);

    writeFileSync(
      configPath,
      JSON.stringify({
        guidelines: { ttlTurns: 4 },
        review: { maxPasses: 3 },
      }),
    );
    const merged = loadSideroomConfig(configPath, {
      guidelines: { gateUnrecognized: true },
      review: { skipWhenVerified: false },
      jev: { model: 'override-model' },
    });
    assert.equal(merged.settings.guidelines.ttlTurns, 4);
    assert.equal(merged.settings.guidelines.gateUnrecognized, true);
    assert.equal(merged.settings.review.maxPasses, 3);
    assert.equal(merged.settings.review.skipWhenVerified, false);
    assert.equal(merged.settings.jev.model, 'override-model');
    assert.deepEqual(merged.warnings, []);

    const replaced = loadSideroomConfig(configPath, {
      guidelines: 'bad',
    });
    assert.deepEqual(replaced.settings.guidelines, DEFAULT_SIDEROOM_SETTINGS.guidelines);
    assert.ok(replaced.warnings.includes('guidelines must be an object'));

    for (const overrides of [undefined, null, {}]) {
      const loaded = loadSideroomConfig(configPath, overrides);
      assert.deepEqual(loaded.warnings, []);
      assert.equal(loaded.settings.guidelines.ttlTurns, 4);
    }
    for (const overrides of [[], 42, true, 'bad']) {
      const loaded = loadSideroomConfig(configPath, overrides);
      assert.ok(loaded.warnings.includes('Plugin options must be a JSON object'));
    }

    const rulesFallback = normalizeSideroomSettings({
      rules: {
        blocking: ['explicit-any', 'unknown-rule', 'comments'],
        notes: 'bad',
        hints: [],
      },
    });
    assert.deepEqual(rulesFallback.settings.rules.blocking, DEFAULT_SIDEROOM_SETTINGS.rules.blocking);
    assert.deepEqual(rulesFallback.settings.rules.notes, DEFAULT_SIDEROOM_SETTINGS.rules.notes);
    assert.deepEqual(rulesFallback.settings.rules.hints, []);
    assert.deepEqual(rulesFallback.warnings, [
      'rules.blocking contains an unknown rule: unknown-rule',
      'rules.notes must be a list of rule ids',
    ]);
  });
});
