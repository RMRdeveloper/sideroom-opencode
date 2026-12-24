import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatJevCommandHelp,
  formatJevStatusReport,
  JEV_COMMAND_NAME,
  parseJevCommand,
  type JevStatusSnapshot,
} from './status.ts';

function buildSnapshot(
  overrides: Partial<JevStatusSnapshot> = {},
): JevStatusSnapshot {
  return {
    status: 'ready',
    model: 'jev-latest',
    calls: 0,
    origin: 'config',
    cutoff: 0.8,
    gate: 0.6,
    mutedRules: [],
    ...overrides,
  };
}

describe('jev status command helpers', () => {
  it('parses status, help, and unknown verbs', () => {
    assert.deepEqual(parseJevCommand(''), { kind: 'status' });
    assert.deepEqual(parseJevCommand('  status  '), { kind: 'status' });
    assert.deepEqual(parseJevCommand('help'), { kind: 'help' });
    assert.deepEqual(parseJevCommand('other'), {
      kind: 'unknown',
      verb: 'other',
    });
    assert.equal(JEV_COMMAND_NAME, 'jev');
  });

  it('formats status for each key source and status hint', () => {
    const ready = formatJevStatusReport(buildSnapshot());
    assert.match(ready, /^Jev review\n/);
    assert.match(ready, /key source: sideroom\.json/);
    assert.match(ready, /model: jev-latest/);
    assert.match(ready, /status: ready/);
    assert.match(ready, /calls: 0/);
    assert.match(ready, /cutoff: 0\.8/);
    assert.match(ready, /gate: 0\.6/);
    assert.match(ready, /muted rules: none/);
    assert.doesNotMatch(ready, /hint:/);

    const environment = formatJevStatusReport(
      buildSnapshot({
        origin: 'environment',
        calls: 4,
        mutedRules: ['debug-artifacts', 'clear-names'],
      }),
    );
    assert.match(
      environment,
      /key source: environment \(TYPESAFE_API_KEY\)/,
    );
    assert.match(environment, /calls: 4/);
    assert.match(environment, /muted rules: debug-artifacts, clear-names/);

    const noKey = formatJevStatusReport(
      buildSnapshot({ status: 'noKey', origin: null }),
    );
    assert.match(noKey, /key source: missing/);
    assert.match(
      noKey,
      /hint: store a key with F10 or export TYPESAFE_API_KEY/,
    );

    const hints: ReadonlyArray<readonly [string, RegExp]> = [
      ['auth', /hint: the configured key was rejected/],
      ['quota', /hint: quota exhausted/],
      ['rateLimited', /hint: paused until the next user prompt/],
      ['unavailable', /hint: requests failed repeatedly/],
    ];
    for (const [status, pattern] of hints) {
      assert.match(
        formatJevStatusReport(buildSnapshot({ status })),
        pattern,
      );
    }
    assert.doesNotMatch(
      formatJevStatusReport(buildSnapshot({ status: 'custom' })),
      /hint:/,
    );
  });

  it('renders command help', () => {
    const help = formatJevCommandHelp();
    assert.match(help, /Jev review control/);
    assert.match(help, /\/jev status/);
    assert.match(help, /\/jev help/);
    assert.match(help, /TYPESAFE_API_KEY/);
  });
});
