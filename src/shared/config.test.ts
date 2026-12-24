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
