import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSessionEvents } from './session-events.ts';
import { createFakeOpenCodeHost } from './test-harness.ts';

describe('session events bridge', () => {
  it('tracks running sessions, dispatches session ids, and stops on dispose', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-events-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const events = createSessionEvents(host.ctx);
      const seen: Array<{ type: string; sessionID: string | undefined }> = [];
      events.on('session.execution.started', (event) => {
        seen.push({ type: event.type, sessionID: event.sessionID });
      });
      events.on('session.execution.interrupted', (event) => {
        seen.push({ type: event.type, sessionID: event.sessionID });
      });
      events.on('session.compaction.ended', (event) => {
        seen.push({ type: event.type, sessionID: event.sessionID });
      });
      events.on('session.forked', async (event) => {
        await Promise.resolve();
        seen.push({ type: event.type, sessionID: event.sessionID });
      });

      assert.equal(events.isRunning('ses_1'), false);
      host.emitHostEvent('session.execution.started', { sessionID: 'ses_1' });
      await host.flushEvents();
      assert.equal(events.isRunning('ses_1'), true);

      host.emitHostEvent('session.execution.succeeded', { sessionID: 'ses_1' });
      await host.flushEvents();
      assert.equal(events.isRunning('ses_1'), false);

      host.emitHostEvent('session.execution.started', { sessionID: 'ses_1' });
      host.emitHostEvent('session.execution.interrupted', { sessionID: 'ses_2' });
      await host.flushEvents();
      assert.equal(events.isRunning('ses_1'), true);

      host.emitHostEvent('session.idle', { sessionID: 'ses_1' });
      host.emitHostEvent('session.execution.started', { sessionID: 'ses_del' });
      host.emitHostEvent('session.deleted', { sessionID: 'ses_del' });
      host.emitHostEvent('session.compaction.ended', { sessionID: 'ses_3' });
      host.emitHostEvent('session.execution.started', {});
      host.emitHostEvent('session.forked', { sessionID: 'ses_child' });
      await host.flushEvents();
      assert.equal(events.isRunning('ses_1'), false);
      assert.equal(events.isRunning('ses_del'), false);
      assert.deepEqual(seen, [
        { type: 'session.execution.started', sessionID: 'ses_1' },
        { type: 'session.execution.started', sessionID: 'ses_1' },
        { type: 'session.execution.interrupted', sessionID: 'ses_2' },
        { type: 'session.execution.started', sessionID: 'ses_del' },
        { type: 'session.compaction.ended', sessionID: 'ses_3' },
        { type: 'session.execution.started', sessionID: undefined },
        { type: 'session.forked', sessionID: 'ses_child' },
      ]);

      events.dispose();
      host.emitHostEvent('session.execution.started', { sessionID: 'ses_4' });
      await host.flushEvents();
      assert.equal(events.isRunning('ses_4'), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
