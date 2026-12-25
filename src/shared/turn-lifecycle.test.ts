import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSessionEvents } from './session-events.ts';
import { createFakeOpenCodeHost } from './test-harness.ts';
import { registerTurnStart } from './turn-lifecycle.ts';

describe('registerTurnStart', () => {
  it('starts a turn on idle prompts, deduplicates first step, and handles queued or lagged turns', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-turn-'));
    try {
      const host = createFakeOpenCodeHost(root);
      let running = false;
      const started: string[] = [];
      await registerTurnStart(
        host.ctx,
        { isSessionRunning: () => running },
        (sessionID) => {
          started.push(sessionID);
        },
      );

      await host.runSessionHook('prompt', {
        sessionID: 'ses_1' as never,
        messageID: 'msg_1' as never,
        delivery: 'steer',
      } as never);
      assert.deepEqual(started, ['ses_1']);

      await host.runStep('ses_1', true);
      assert.deepEqual(started, ['ses_1']);
      await host.runStep('ses_1', false);
      assert.deepEqual(started, ['ses_1']);

      running = true;
      await host.runSessionHook('prompt', {
        sessionID: 'ses_1' as never,
        messageID: 'msg_steer' as never,
        delivery: 'steer',
      } as never);
      await host.runStep('ses_1', false);
      assert.deepEqual(started, ['ses_1']);

      await host.runSessionHook('prompt', {
        sessionID: 'ses_1' as never,
        messageID: 'msg_queued' as never,
        delivery: 'queue',
      } as never);
      assert.deepEqual(started, ['ses_1']);
      await host.runStep('ses_1', true);
      assert.deepEqual(started, ['ses_1', 'ses_1']);
      await host.runStep('ses_1', false);
      assert.deepEqual(started, ['ses_1', 'ses_1']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('clears the first-step dedup marker on idle, revert, and delete events', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-turn-events-'));
    const host = createFakeOpenCodeHost(root);
    const sessionEvents = createSessionEvents(host.ctx);
    try {
      const started: string[] = [];
      await registerTurnStart(
        host.ctx,
        { sessionEvents },
        (sessionID) => {
          started.push(sessionID);
        },
      );

      const triggerPrompt = async (sessionID: string): Promise<void> => {
        await host.runSessionHook('prompt', {
          sessionID: sessionID as never,
        } as never);
      };

      await triggerPrompt('ses_e');
      await host.runIdle('ses_e');
      await host.runStep('ses_e', true);
      assert.equal(started.length, 2);

      for (const eventType of [
        'session.revert.staged',
        'session.revert.committed',
        'session.revert.cleared',
        'session.deleted',
      ]) {
        const beforeCount: number = started.length;
        await triggerPrompt('ses_e');
        host.emitHostEvent(eventType, {});
        host.emitHostEvent(eventType, { sessionID: 'ses_e' });
        await host.flushEvents();
        await host.runStep('ses_e', true);
        assert.equal(started.length, beforeCount + 2, eventType);
      }
    } finally {
      sessionEvents.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
