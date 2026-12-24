import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSideroomBus } from './bus.ts';

describe('SideroomBus', () => {
  it('buffers review notes per session and drains them with confirmation', () => {
    const bus = createSideroomBus();
    bus.emitReviewNote('ses_1', 'Note A');
    bus.emitReviewNote('ses_2', 'Note B');

    assert.equal(bus.hasPendingReviewNotes('ses_1'), true);
    assert.equal(bus.hasPendingReviewNotes('ses_2'), true);

    const drained = bus.pullReviewNotes('ses_1');
    assert.deepEqual(drained, ['Note A']);
    assert.equal(bus.hasPendingReviewNotes('ses_1'), false);
    assert.equal(bus.hasPendingReviewNotes('ses_2'), true);
  });

  it('awaits all registered settle waiters for a session', async () => {
    const bus = createSideroomBus();
    const order: string[] = [];
    bus.registerSettleWaiter(async (sessionID) => {
      await Promise.resolve();
      order.push(`first:${sessionID}`);
    });
    bus.registerSettleWaiter(async (sessionID) => {
      order.push(`second:${sessionID}`);
    });

    await bus.waitForSettle('ses_42');
    assert.deepEqual(order.sort(), ['first:ses_42', 'second:ses_42']);
  });

  it('provides rules status snapshots per session', () => {
    const bus = createSideroomBus();
    bus.registerRulesStatusProvider((sessionID) => ({
      degradedRules: sessionID === 'ses_1' ? ['braced-conditionals'] : [],
      openNotes: [{ target: 'src/a.ts', rules: ['clear-names'] }],
    }));

    assert.deepEqual(bus.readRulesStatus('ses_1'), {
      degradedRules: ['braced-conditionals'],
      openNotes: [{ target: 'src/a.ts', rules: ['clear-names'] }],
    });
  });
});
