import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CALIBRATION_MIN_SAMPLES,
  createJevMetrics,
} from './metrics.ts';
import type { JevNote } from './model.ts';

function note(path: string, ruleId: string): JevNote {
  return {
    path,
    ruleId,
    probability: 0.9,
    model: 'jev-test',
    dependencies: [],
  };
}

test('mutes a rule only after reaching min samples below the acceptance floor', () => {
  const metrics = createJevMetrics();
  for (let turn = 1; turn < CALIBRATION_MIN_SAMPLES; turn += 1) {
    metrics.delivered([note(`src/f${String(turn)}.ts`, 'guard-clauses')], turn);
  }
  assert.equal(metrics.muted().has('guard-clauses'), false);

  metrics.delivered([note('src/f10.ts', 'guard-clauses')], 10);
  assert.equal(metrics.muted().has('guard-clauses'), true);

  for (let turn = 1; turn <= CALIBRATION_MIN_SAMPLES; turn += 1) {
    const path = `src/ok${String(turn)}.ts`;
    metrics.delivered([note(path, 'immutability')], turn);
    if (turn <= 2) {
      metrics.mutation(path, turn);
    }
  }
  assert.equal(metrics.snapshot().rules.immutability?.rate, 0.2);
  assert.equal(metrics.muted().has('immutability'), false);
});

test('counts a follow-up mutation to the named file within the acceptance window and resets cleanly', () => {
  const metrics = createJevMetrics();
  metrics.delivered([note('src/a.ts', 'fail-fast')], 2);
  metrics.mutation('src/other.ts', 2);
  metrics.mutation('src/a.ts', 1);
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 0);

  metrics.settle(3);
  metrics.mutation('src/a.ts', 3);
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);

  metrics.delivered([note('src/b.ts', 'fail-fast')], 3);
  metrics.settle(5);
  metrics.mutation('src/b.ts', 5);

  assert.deepEqual(metrics.snapshot().rules['fail-fast'], {
    emitted: 2,
    accepted: 1,
    rate: 0.5,
  });

  metrics.delivered([note('src/c.ts', 'fail-fast')], 5);
  metrics.reset();
  assert.deepEqual(metrics.snapshot().rules, {});
  metrics.mutation('src/c.ts', 5);
  metrics.delivered([note('src/d.ts', 'fail-fast')], 6);
  assert.deepEqual(metrics.snapshot().rules['fail-fast'], {
    emitted: 1,
    accepted: 0,
    rate: 0,
  });
});
