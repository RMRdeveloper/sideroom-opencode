import assert from 'node:assert/strict';
import test from 'node:test';
import { JevReviewQueue } from './queue.ts';

function deferred() {
  let release: () => void = () => { throw new Error('Gate is not ready'); };
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release: () => release() };
}

test('runs one review at a time and retains only the latest queued version', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  const seen: string[] = [];
  queue.enqueue({ key: 'active', run: async () => { started.release(); await gate.promise; } });
  await started.promise;
  queue.enqueue({ key: 'next', run: async () => { seen.push('obsolete'); } });
  queue.enqueue({ key: 'next', run: async () => { seen.push('latest'); } });
  assert.deepEqual(seen, []);
  gate.release();
  await queue.drain();
  assert.deepEqual(seen, ['latest']);
});

test('invalidates snapshots when a source dependency changes', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  let activeSignal: AbortSignal | undefined;
  let queuedRan = false;
  queue.enqueue({ key: 'active', dependencies: ['src/dependency.ts'], run: async (signal) => { activeSignal = signal; started.release(); await gate.promise; } });
  await started.promise;
  queue.enqueue({ key: 'queued', dependencies: ['src/dependency.ts'], run: async () => { queuedRan = true; } });
  queue.invalidate('src/dependency.ts');
  assert.equal(activeSignal?.aborted, true);
  gate.release();
  await queue.drain();
  assert.equal(queuedRan, false);
});

test('a full backlog applies backpressure without losing files and reset cancels outstanding work', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  const seen: number[] = [];
  let cancelled: AbortSignal | undefined;
  queue.enqueue({ key: 'active', run: async (signal) => { cancelled = signal; started.release(); await gate.promise; } });
  await started.promise;
  const producers: (Promise<void> | undefined)[] = [];
  for (let index = 0; index < 40; index += 1) {
    producers.push(queue.enqueue({ key: `file-${index}`, run: async () => { seen.push(index); } }));
  }
  assert.equal(producers[15], undefined);
  assert.ok(producers[16] instanceof Promise);
  gate.release();
  await Promise.all(producers);
  await queue.drain();
  assert.equal(seen.length, 40);
  assert.equal(seen.at(-1), 39);
  const nextGate = deferred();
  const nextStarted = deferred();
  queue.enqueue({ key: 'another', run: async (signal) => { cancelled = signal; nextStarted.release(); await nextGate.promise; } });
  await nextStarted.promise;
  queue.cancel();
  assert.equal(cancelled?.aborted, true);
  nextGate.release();
  await queue.drain();
});

test('forwards run cancellation and surfaces unexpected failures at the boundary', async () => {
  const queue = new JevReviewQueue();
  const controller = new AbortController();
  controller.abort();
  queue.enqueue({ key: 'cancelled', signal: controller.signal, run: async () => { assert.fail('cancelled work must not run'); } });
  await queue.drain();
  queue.enqueue({ key: 'broken', run: async () => { throw new Error('unexpected review error'); } });
  await assert.rejects(queue.drain(), /Jev background review failed/);
  await queue.drain();
});

test('reset also cancels producers waiting for capacity', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  queue.enqueue({ key: 'active', run: async () => { started.release(); await gate.promise; } });
  await started.promise;
  for (let index = 0; index < 16; index += 1) {
    queue.enqueue({ key: `queued-${index}`, run: async () => { assert.fail('reset must cancel queued work'); } });
  }
  const blocked = queue.enqueue({ key: 'blocked', run: async () => { assert.fail('reset must cancel waiting producers'); } });
  assert.ok(blocked instanceof Promise);
  queue.cancel();
  gate.release();
  await blocked;
  await queue.drain();
});

test('drain stops waiting when the timeout elapses or the signal aborts', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  queue.enqueue({
    key: 'slow',
    run: async () => {
      started.release();
      await gate.promise;
    },
  });
  await started.promise;

  const startedAt = Date.now();
  await queue.drain(25);
  assert.ok(Date.now() - startedAt < 500);

  const controller = new AbortController();
  const waiting = queue.drain(5_000, controller.signal);
  controller.abort();
  await waiting;

  queue.cancel();
  gate.release();
  await queue.drain();
});

test('runs several reviews at once up to the configured limit', async () => {
  const queue = new JevReviewQueue(() => 2);
  const firstGate = deferred();
  const secondGate = deferred();
  const thirdGate = deferred();
  const started: string[] = [];
  queue.enqueue({
    key: 'one',
    run: async () => {
      started.push('one');
      await firstGate.promise;
    },
  });
  queue.enqueue({
    key: 'two',
    run: async () => {
      started.push('two');
      await secondGate.promise;
    },
  });
  queue.enqueue({
    key: 'three',
    run: async () => {
      started.push('three');
      await thirdGate.promise;
    },
  });

  await tick();
  assert.deepEqual(started, ['one', 'two']);

  firstGate.release();
  await tick();
  assert.deepEqual(started, ['one', 'two', 'three']);

  secondGate.release();
  thirdGate.release();
  await queue.drain();
});

test('keeps one review at a time by default', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started: string[] = [];
  queue.enqueue({ key: 'one', run: async () => { started.push('one'); await gate.promise; } });
  queue.enqueue({ key: 'two', run: async () => { started.push('two'); } });

  await tick();
  assert.deepEqual(started, ['one']);

  gate.release();
  await queue.drain();
  assert.deepEqual(started, ['one', 'two']);
});

test('invalidates queued and running jobs by key and ignores failures after cancel', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  const ran: string[] = [];
  let activeSignal: AbortSignal | undefined;
  queue.enqueue({
    key: 'active',
    run: async (signal) => {
      activeSignal = signal;
      started.release();
      await gate.promise;
      throw new Error('late failure after abort');
    },
  });
  await started.promise;
  queue.enqueue({
    key: 'queued',
    dependencies: ['dep'],
    run: async () => {
      ran.push('queued');
    },
  });
  queue.invalidate('queued');
  queue.invalidate('dep');
  queue.invalidate('unrelated');
  queue.cancel();
  assert.equal(activeSignal?.aborted, true);
  gate.release();
  await queue.drain();
  assert.deepEqual(ran, []);
});

test('clamps concurrency limits, returns from pre-aborted drains, and releases waiting jobs', async () => {
  const controller = new AbortController();
  controller.abort();
  await new JevReviewQueue().drain(undefined, controller.signal);

  const queue = new JevReviewQueue(() => 0);
  const gate = deferred();
  const started: string[] = [];
  queue.enqueue({
    key: 'first',
    run: async () => {
      started.push('first');
      await gate.promise;
    },
  });
  queue.enqueue({
    key: 'second',
    run: async () => {
      started.push('second');
    },
  });
  await tick();
  assert.deepEqual(started, ['first']);
  gate.release();
  await queue.drain();
  assert.deepEqual(started, ['first', 'second']);

  const failing = new JevReviewQueue();
  failing.enqueue({
    key: 'fail',
    run: async () => {
      throw new Error('boom');
    },
  });
  await assert.rejects(failing.drain(), /Jev background review failed/);
});

test('invalidates waiting producers before they acquire capacity', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  const seen: number[] = [];
  queue.enqueue({
    key: 'active',
    run: async () => {
      started.release();
      await gate.promise;
    },
  });
  await started.promise;
  for (let index = 0; index < 16; index += 1) {
    queue.enqueue({
      key: `queued-${String(index)}`,
      run: async () => {
        seen.push(index);
      },
    });
  }
  let blockedRan = false;
  const blocked = queue.enqueue({
    key: 'blocked',
    dependencies: ['src/dependency.ts'],
    run: async () => {
      blockedRan = true;
    },
  });
  assert.ok(blocked instanceof Promise);
  queue.invalidate('src/dependency.ts');
  gate.release();
  await blocked;
  await queue.drain();
  assert.equal(blockedRan, false);
  assert.equal(seen.length, 16);
});

test('returns immediately for a pre-aborted drain while work is running', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  queue.enqueue({
    key: 'slow',
    run: async () => {
      started.release();
      await gate.promise;
    },
  });
  await started.promise;
  const controller = new AbortController();
  controller.abort();
  let finished = false;
  void queue.drain(undefined, controller.signal).then(() => {
    finished = true;
  });
  await tick();
  queue.cancel();
  gate.release();
  await queue.drain();
  assert.equal(finished, true);
});

test('drain with only a signal stops waiting when aborted', async () => {
  const queue = new JevReviewQueue();
  const gate = deferred();
  const started = deferred();
  queue.enqueue({
    key: 'slow',
    run: async () => {
      started.release();
      await gate.promise;
    },
  });
  await started.promise;
  const controller = new AbortController();
  let finished = false;
  const waiting = queue.drain(undefined, controller.signal).then(() => {
    finished = true;
  });
  controller.abort();
  await Promise.race([
    waiting,
    new Promise<void>((resolve) => setTimeout(resolve, 100)),
  ]);
  assert.equal(finished, true);
  queue.cancel();
  gate.release();
  await queue.drain();
});

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
