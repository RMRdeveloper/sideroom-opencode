import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startHeartbeat } from './heartbeat.ts';

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function ignoreError(): void {}

describe('startHeartbeat', () => {
  it('attempts immediately and runs the available hook when connected', async () => {
    let callback: (() => void) | undefined;
    let cancelled = false;
    let availableCalls = 0;
    const stop = startHeartbeat({
      attempt: async () => true,
      onAvailable: () => {
        availableCalls += 1;
      },
      onError: ignoreError,
      intervalMs: 2_000,
      schedule: (handler) => {
        callback = handler;
        return () => {
          cancelled = true;
        };
      },
    });
    await flush();
    assert.equal(availableCalls, 1);
    assert.ok(callback !== undefined);
    callback?.();
    await flush();
    assert.equal(availableCalls, 2);
    stop();
    assert.equal(cancelled, true);
  });

  it('does not run the available hook while the server is unavailable', async () => {
    let availableCalls = 0;
    const stop = startHeartbeat({
      attempt: async () => false,
      onAvailable: () => {
        availableCalls += 1;
      },
      onError: ignoreError,
      intervalMs: 2_000,
      schedule: () => () => {},
    });
    await flush();
    assert.equal(availableCalls, 0);
    stop();
  });

  it('retries on later ticks and skips overlapping attempts', async () => {
    let callback: (() => void) | undefined;
    let attempts = 0;
    let resolveAttempt: ((available: boolean) => void) | undefined;
    let availableCalls = 0;
    const stop = startHeartbeat({
      attempt: () => {
        attempts += 1;
        return new Promise<boolean>((resolve) => {
          resolveAttempt = resolve;
        });
      },
      onAvailable: () => {
        availableCalls += 1;
      },
      onError: ignoreError,
      intervalMs: 2_000,
      schedule: (handler) => {
        callback = handler;
        return () => {};
      },
    });
    assert.equal(attempts, 1);
    callback?.();
    assert.equal(attempts, 1);
    resolveAttempt?.(true);
    await flush();
    assert.equal(availableCalls, 1);
    callback?.();
    assert.equal(attempts, 2);
    resolveAttempt?.(false);
    await flush();
    assert.equal(availableCalls, 1);
    stop();
  });

  it('reports attempt rejections and keeps ticking', async () => {
    let callback: (() => void) | undefined;
    let attempts = 0;
    let availableCalls = 0;
    const errors: unknown[] = [];
    const stop = startHeartbeat({
      attempt: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('server unavailable');
        }
        return true;
      },
      onAvailable: () => {
        availableCalls += 1;
      },
      onError: (error) => {
        errors.push(error);
      },
      intervalMs: 2_000,
      schedule: (handler) => {
        callback = handler;
        return () => {};
      },
    });
    await flush();
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /server unavailable/);
    assert.equal(availableCalls, 0);
    callback?.();
    await flush();
    assert.equal(availableCalls, 1);
    stop();
  });

  it('drops an in-flight success after stop', async () => {
    let resolveAttempt: ((available: boolean) => void) | undefined;
    let availableCalls = 0;
    const stop = startHeartbeat({
      attempt: () =>
        new Promise<boolean>((resolve) => {
          resolveAttempt = resolve;
        }),
      onAvailable: () => {
        availableCalls += 1;
      },
      onError: ignoreError,
      intervalMs: 2_000,
      schedule: () => () => {},
    });
    stop();
    resolveAttempt?.(true);
    await flush();
    assert.equal(availableCalls, 0);
  });
});
