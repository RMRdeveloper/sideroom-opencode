import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTuiPresence } from './tui-presence.ts';

describe('createTuiPresence', () => {
  it('tracks attached clients until they detach', () => {
    const presence = createTuiPresence({ now: () => 1_000 });
    assert.equal(presence.isAttached(), false);
    presence.attach('tui_1');
    assert.equal(presence.isAttached(), true);
    presence.detach('tui_1');
    assert.equal(presence.isAttached(), false);
  });

  it('ignores empty client ids', () => {
    const presence = createTuiPresence({ now: () => 1_000 });
    presence.attach('');
    assert.equal(presence.isAttached(), false);
  });

  it('expires clients that stop sending heartbeats', () => {
    let now = 1_000;
    const presence = createTuiPresence({ now: () => now, ttlMs: 5_000 });
    presence.attach('tui_1');
    now = 5_999;
    assert.equal(presence.isAttached(), true);
    now = 6_000;
    assert.equal(presence.isAttached(), true);
    now = 6_001;
    assert.equal(presence.isAttached(), false);
  });

  it('keeps a client alive when it re-attaches before the ttl', () => {
    let now = 1_000;
    const presence = createTuiPresence({ now: () => now, ttlMs: 5_000 });
    presence.attach('tui_1');
    now = 4_000;
    presence.attach('tui_1');
    now = 9_000;
    assert.equal(presence.isAttached(), true);
    now = 9_001;
    assert.equal(presence.isAttached(), false);
  });

  it('stays attached while any live client remains', () => {
    let now = 1_000;
    const presence = createTuiPresence({ now: () => now, ttlMs: 5_000 });
    presence.attach('tui_1');
    now = 3_000;
    presence.attach('tui_2');
    now = 6_500;
    assert.equal(presence.isAttached(), true);
    now = 8_001;
    assert.equal(presence.isAttached(), false);
  });

  it('clears every client when the plugin unloads', () => {
    const presence = createTuiPresence({ now: () => 1_000 });
    presence.attach('tui_1');
    presence.attach('tui_2');
    presence.clear();
    assert.equal(presence.isAttached(), false);
  });
});
