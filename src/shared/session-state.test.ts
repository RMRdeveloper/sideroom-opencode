import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSessionRegistry } from './session-state.ts';

describe('SessionRegistry', () => {
  it('lazily creates isolated state per sessionID and resets cleanly', () => {
    const registry = createSessionRegistry(() => ({ count: 0 }));
    const first = registry.get('ses_a');
    first.count = 3;
    const second = registry.get('ses_b');
    assert.equal(second.count, 0);
    assert.equal(registry.get('ses_a').count, 3);

    registry.delete('ses_a');
    assert.equal(registry.get('ses_a').count, 0);
  });

  it('clones parent state when a session forks', () => {
    const registry = createSessionRegistry(
      () => ({ items: [] as string[] }),
      (source) => ({ items: [...source.items] }),
    );
    registry.get('ses_parent').items.push('step-1');
    registry.fork('ses_parent', 'ses_child');

    registry.get('ses_child').items.push('step-2');
    assert.deepEqual(registry.get('ses_parent').items, ['step-1']);
    assert.deepEqual(registry.get('ses_child').items, ['step-1', 'step-2']);
  });
});
