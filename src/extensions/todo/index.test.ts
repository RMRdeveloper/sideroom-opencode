import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSessionEvents } from '../../shared/session-events.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerTodo } from './index.ts';
import { TOOL_NAME, UI_UNAVAILABLE } from './model.ts';

describe('todo extension (OpenCode v2)', () => {
  it('fails fast on propose when no interactive TUI is connected, while update works headless', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    let tuiAttached = false;
    const events: unknown[] = [];

    const controller = await registerTodo(host.ctx, {
      isInteractive: () => tuiAttached,
      onBoardUpdated: (payload) => {
        events.push(payload);
      },
    });

    await assert.rejects(
      () =>
        host.invokeTool(
          TOOL_NAME,
          {
            action: 'propose',
            items: [
              { id: 'step1', content: 'Build module', status: 'in_progress' },
              { id: 'step2', content: 'Verify tests', status: 'pending' },
            ],
          },
          { sessionID: 'ses_1' as never },
        ),
      { message: UI_UNAVAILABLE },
    );

    tuiAttached = true;
    const okPropose = await host.invokeTool(
      TOOL_NAME,
      {
        action: 'propose',
        items: [
          { id: 'step1', content: 'Build module', status: 'in_progress' },
          { id: 'step2', content: 'Verify tests', status: 'pending' },
        ],
      },
      { sessionID: 'ses_1' as never },
    );
    assert.match(String(okPropose.content), /Board proposed: 2 items\./);
    assert.equal(controller.getItems('ses_1').length, 2);
    assert.equal(events.length, 1);

    const step1 = await host.runStep('ses_1');
    assert.equal(step1.messages.length, 1);
    assert.match(step1.messages[0]?.text ?? '', /sideroom_todo/);
    assert.match(step1.messages[0]?.text ?? '', /Build module/);

    const step2 = await host.runStep('ses_1', false);
    assert.equal(step2.messages.length, 0);

    tuiAttached = false;
    const updated = await host.invokeTool(
      TOOL_NAME,
      {
        action: 'update',
        patches: [
          { id: 'step1', status: 'completed' },
          { id: 'step2', status: 'in_progress' },
        ],
      },
      { sessionID: 'ses_1' as never },
    );
    assert.match(String(updated.content), /Board updated/);
    assert.equal(controller.getItems('ses_1')[0]?.status, 'completed');
    assert.equal(controller.getItems('ses_1')[1]?.status, 'in_progress');

    const step3 = await host.runStep('ses_1', false);
    assert.equal(step3.messages.length, 1);
    assert.match(step3.messages[0]?.text ?? '', /Verify tests/);
  });

  it('reminds once per turn after a successful file mutation while the board has open items', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    await registerTodo(host.ctx, {
      isInteractive: () => true,
      onBoardUpdated: () => {},
    });

    await host.runToolAfter({
      tool: 'write',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'call_1' as never,
      input: { path: 'src/a.ts', content: 'export const x = 1;' },
      status: 'completed',
      result: { content: 'Wrote src/a.ts' },
    });

    assert.equal(host.syntheticCalls.length, 1);
    assert.equal(host.syntheticCalls[0]?.resume, false);
    assert.match(host.syntheticCalls[0]?.text ?? '', /sideroom_todo propose/);

    await host.runToolAfter({
      tool: 'edit',
      codemode: false,
      sessionID: 'ses_1' as never,
      agent: 'build' as never,
      messageID: 'msg_1' as never,
      id: 'call_2' as never,
      input: { path: 'src/a.ts' },
      status: 'completed',
      result: { content: 'Edited src/a.ts' },
    });
    assert.equal(host.syntheticCalls.length, 1);
  });

  it('restores the board from session history on fork and revert and re-sends it after compaction', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const sessionEvents = createSessionEvents(host.ctx);
    const controller = await registerTodo(host.ctx, {
      isInteractive: () => true,
      sessionEvents,
      onBoardUpdated: () => {},
    });
    const items = [
      { id: 'one', content: 'First step', status: 'in_progress' as const },
      { id: 'two', content: 'Second step', status: 'pending' as const },
    ];
    await host.invokeTool(
      TOOL_NAME,
      { action: 'propose', items },
      { sessionID: 'ses_parent' as never },
    );
    host.setSessionContext('ses_child', [
      {
        type: 'assistant',
        content: [
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              input: { action: 'propose', items },
              metadata: { items },
            },
          },
        ],
      },
    ]);

    host.emitHostEvent('session.forked', {
      sessionID: 'ses_child',
      parentID: 'ses_parent',
    });
    await host.flushEvents();
    assert.deepEqual(controller.getItems('ses_child'), items);

    const firstStep = await host.runStep('ses_child');
    assert.equal(firstStep.messages.length, 1);
    const quietStep = await host.runStep('ses_child', false);
    assert.equal(quietStep.messages.length, 0);
    host.emitHostEvent('session.compaction.ended', {
      sessionID: 'ses_child',
      reason: 'auto',
    });
    await host.flushEvents();
    const afterCompaction = await host.runStep('ses_child', false);
    assert.equal(afterCompaction.messages.length, 1);

    host.setSessionContext('ses_parent', []);
    host.emitHostEvent('session.revert.committed', {
      sessionID: 'ses_parent',
      to: 'msg_0',
    });
    await host.flushEvents();
    assert.deepEqual(controller.getItems('ses_parent'), []);
    sessionEvents.dispose();
  });
});
