import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createSessionEvents } from '../../shared/session-events.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import {
  registerTodo,
  TODO_PROMPT_HEADING,
} from './index.ts';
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
    await host.runToolAfter({
      tool: 'write',
      codemode: false,
      sessionID: 'ses_parent' as never,
      agent: 'build' as never,
      messageID: 'msg_before_revert' as never,
      id: 'call_before_revert' as never,
      input: { path: 'src/a.ts', content: 'export const a = 1;' },
      status: 'completed',
      result: { content: 'ok' },
    });
    assert.equal(host.syntheticCalls.length, 1);

    host.emitHostEvent('session.revert.committed', {
      sessionID: 'ses_parent',
      to: 'msg_0',
    });
    await host.flushEvents();
    assert.deepEqual(controller.getItems('ses_parent'), []);
    await host.runToolAfter({
      tool: 'write',
      codemode: false,
      sessionID: 'ses_parent' as never,
      agent: 'build' as never,
      messageID: 'msg_after_revert' as never,
      id: 'call_after_revert' as never,
      input: { path: 'src/b.ts', content: 'export const b = 1;' },
      status: 'completed',
      result: { content: 'ok' },
    });
    assert.equal(host.syntheticCalls.length, 2);
    host.emitHostEvent('session.revert.staged', {
      sessionID: 'ses_parent',
    });
    await host.flushEvents();
    assert.deepEqual(controller.getItems('ses_parent'), []);

    host.emitHostEvent('session.deleted', {});
    host.emitHostEvent('session.deleted', { sessionID: 'ses_parent' });
    await host.flushEvents();
    assert.equal(host.storage.has('sideroom:todo:ses_parent'), false);
    sessionEvents.dispose();
  });
});

describe('todo storage, history, prompts, and reminders', () => {
  const validItems = [
    { id: 'one', content: 'First step', status: 'in_progress' as const },
    { id: 'two', content: 'Second step', status: 'pending' as const },
  ];

  it('loads and validates stored boards, tracks controller state, and persists proposals', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const updated: unknown[] = [];
    host.storage.set('sideroom:todo:ses_valid', validItems);
    host.storage.set('sideroom:todo:ses_empty', []);
    host.storage.set('sideroom:todo:ses_bad_status', [
      { id: 'one', content: 'First', status: 'bogus' },
    ]);
    host.storage.set('sideroom:todo:ses_null_entry', [null]);
    host.storage.set('sideroom:todo:ses_bad_id', [
      { id: 1, content: 'First', status: 'pending' },
    ]);
    host.storage.set('sideroom:todo:ses_bad_content', [
      { id: 'one', content: 2, status: 'pending' },
    ]);
    host.storage.set('sideroom:todo:ses_bad_status_type', [
      { id: 'one', content: 'First', status: 3 },
    ]);
    host.storage.set('sideroom:todo:ses_non_array', { items: [] });
    const controller = await registerTodo(host.ctx, {
      isInteractive: async () => true,
      onBoardUpdated: (payload) => {
        updated.push(payload);
      },
    });

    assert.deepEqual(await controller.loadItems('ses_valid'), validItems);
    assert.deepEqual(await controller.loadItems('ses_valid'), validItems);
    assert.deepEqual(controller.getItems('ses_valid'), validItems);
    assert.deepEqual(await controller.loadItems('ses_empty'), []);
    assert.deepEqual(controller.getItems('ses_unknown'), []);
    for (const sessionID of [
      'ses_bad_status',
      'ses_null_entry',
      'ses_bad_id',
      'ses_bad_content',
      'ses_bad_status_type',
      'ses_non_array',
    ]) {
      assert.deepEqual(await controller.loadItems(sessionID), [], sessionID);
    }

    const one = await host.invokeTool(
      TOOL_NAME,
      {
        action: 'propose',
        items: [{ id: 'single', content: 'Only step', status: 'in_progress' }],
      },
      { sessionID: 'ses_propose' as never },
    );
    assert.equal(String(one.content), 'Board proposed: 1 item.');
    assert.deepEqual(host.storage.get('sideroom:todo:ses_propose'), [
      { id: 'single', content: 'Only step', status: 'in_progress' },
    ]);
    assert.equal(updated.length, 1);

    const updatedOne = await host.invokeTool(
      TOOL_NAME,
      {
        action: 'update',
        patches: [{ id: 'single', status: 'completed' }],
      },
      { sessionID: 'ses_propose' as never },
    );
    assert.equal(String(updatedOne.content), 'Board updated: 1 item.');
    assert.equal(controller.getItems('ses_propose')[0]?.status, 'completed');

    const cleared = await host.invokeTool(
      TOOL_NAME,
      { action: 'propose', items: [] },
      { sessionID: 'ses_propose' as never },
    );
    assert.equal(String(cleared.content), 'Board cleared: no items left.');
    assert.deepEqual(host.storage.get('sideroom:todo:ses_propose'), []);

    await assert.rejects(
      () =>
        host.invokeTool(
          TOOL_NAME,
          { action: 'update', patches: [{ id: 'missing', status: 'completed' }] },
          { sessionID: 'ses_propose' as never },
        ),
      /No item on the board/,
    );
    await assert.rejects(
      () =>
        host.invokeTool(
          TOOL_NAME,
          { action: 'bogus' },
          { sessionID: 'ses_propose' as never },
        ),
      /does not match the schema/,
    );
  });

  it('appends the context prompt and resets reminders only for idle sessions', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    host.storage.set('sideroom:todo:ses_remind', validItems);
    let running = false;
    const interactive = false;
    let asyncInteractive = false;
    const controller = await registerTodo(host.ctx, {
      isInteractive: (sessionID) => {
        if (sessionID === 'ses_async') {
          return Promise.resolve(asyncInteractive);
        }
        return interactive;
      },
      isSessionRunning: () => running,
      onBoardUpdated: () => {},
    });
    await controller.loadItems('ses_remind');

    const system: SystemPart[] = [];
    await host.runSessionHook('context', {
      sessionID: 'ses_remind',
      agent: 'build',
      model: { id: 'm', providerID: 'p' },
      system,
      messages: [],
      options: {},
      tools: {},
    } as never);
    assert.equal(system.length, 1);
    assert.ok(system[0]?.text.includes(TODO_PROMPT_HEADING));
    await host.runSessionHook('context', {
      sessionID: 'ses_remind',
      agent: 'build',
      model: { id: 'm', providerID: 'p' },
      system,
      messages: [],
      options: {},
      tools: {},
    } as never);
    assert.equal(system.length, 1);

    let callCount = 0;
    const afterEvent = async (
      sessionID: string,
      tool: string,
      status: 'completed' | 'error' = 'completed',
    ): Promise<void> => {
      callCount += 1;
      await host.runToolAfter({
        tool,
        codemode: false,
        sessionID: sessionID as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: `call_${String(callCount)}` as never,
        input: { path: 'src/a.ts' },
        status,
        result: { content: 'ok' },
      } as never);
    };

    await afterEvent('ses_remind', 'write', 'error');
    await afterEvent('ses_remind', 'read');
    assert.equal(host.syntheticCalls.length, 0);
    await afterEvent('ses_remind', 'write');
    assert.equal(host.syntheticCalls.length, 1);
    assert.equal(host.syntheticCalls[0]?.resume, false);
    assert.match(host.syntheticCalls[0]?.text ?? '', /Update sideroom_todo/);
    await afterEvent('ses_remind', 'edit');
    assert.equal(host.syntheticCalls.length, 1);

    running = true;
    await host.runSessionHook('prompt', {
      sessionID: 'ses_remind' as never,
    } as never);
    await afterEvent('ses_remind', 'write');
    assert.equal(host.syntheticCalls.length, 1);
    running = false;
    await host.runSessionHook('prompt', {
      sessionID: 'ses_remind' as never,
    } as never);
    await afterEvent('ses_remind', 'write');
    assert.equal(host.syntheticCalls.length, 2);

    await afterEvent('ses_async', 'write');
    assert.equal(host.syntheticCalls.length, 2);
    asyncInteractive = true;
    await afterEvent('ses_async', 'write');
    assert.equal(host.syntheticCalls.length, 3);
    assert.match(host.syntheticCalls[2]?.text ?? '', /propose/);

    host.storage.set('sideroom:todo:ses_done', [
      { id: 'done', content: 'Done', status: 'completed' },
      { id: 'drop', content: 'Dropped', status: 'cancelled' },
    ]);
    await controller.loadItems('ses_done');
    await afterEvent('ses_done', 'write');
    assert.equal(host.syntheticCalls.length, 3);
  });

  it('restores boards from metadata or input history and tolerates bad history entries', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const sessionEvents = createSessionEvents(host.ctx);
    const updated: Array<{ readonly sessionID: string; readonly items: readonly unknown[] }> = [];
    const controller = await registerTodo(host.ctx, {
      isInteractive: () => true,
      sessionEvents,
      onBoardUpdated: (payload) => {
        updated.push(payload);
      },
    });
    const first = {
      id: 'one',
      content: 'First step',
      status: 'in_progress' as const,
    };

    host.setSessionContext('ses_fallback', [
      {
        type: 'assistant',
        content: [
          { type: 'tool', name: 'read', state: { status: 'completed' } },
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              metadata: { items: [{ id: 1 }] },
              input: { action: 'propose', items: [first] },
            },
          },
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              input: {
                action: 'update',
                patches: [{ id: 'one', status: 'completed' }],
              },
            },
          },
          {
            type: 'tool',
            name: TOOL_NAME,
            state: { status: 'completed', input: { action: 'bad' } },
          },
        ],
      },
    ]);
    host.setSessionContext('ses_apply_error', [
      {
        type: 'assistant',
        content: [
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              metadata: { items: [first] },
              input: { action: 'propose', items: [first] },
            },
          },
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              input: { action: 'update', patches: [{ id: 'missing' }] },
            },
          },
        ],
      },
    ]);
    host.setSessionContext('ses_empty_history', []);
    host.setSessionContext('ses_bad_metadata', [
      {
        type: 'assistant',
        content: [
          {
            type: 'tool',
            name: TOOL_NAME,
            state: {
              status: 'completed',
              metadata: { items: [{ id: 1 }] },
              input: 'not-an-object',
            },
          },
        ],
      },
    ]);

    for (const sessionID of [
      'ses_fallback',
      'ses_apply_error',
      'ses_empty_history',
      'ses_bad_metadata',
    ]) {
      host.emitHostEvent('session.forked', { sessionID });
    }
    host.emitHostEvent('session.forked', {});
    host.emitHostEvent('session.revert.cleared', {});
    host.emitHostEvent('session.compaction.ended', {});
    await host.flushEvents();

    assert.deepEqual(controller.getItems('ses_fallback'), [
      { ...first, status: 'completed' },
    ]);
    assert.deepEqual(controller.getItems('ses_apply_error'), [first]);
    assert.deepEqual(controller.getItems('ses_empty_history'), []);
    assert.deepEqual(controller.getItems('ses_bad_metadata'), []);
    assert.ok(updated.some((entry) => entry.sessionID === 'ses_fallback'));
    sessionEvents.dispose();
  });

  it('does not resend unchanged steps and handles empty boards after updates', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const controller = await registerTodo(host.ctx, {
      isInteractive: () => true,
      onBoardUpdated: () => {},
    });
    const empty = await host.runStep('ses_steps');
    assert.equal(empty.messages.length, 0);
    await host.invokeTool(
      TOOL_NAME,
      {
        action: 'propose',
        items: [
          { id: 'one', content: 'First', status: 'in_progress' },
          { id: 'two', content: 'Second', status: 'pending' },
        ],
      },
      { sessionID: 'ses_steps' as never },
    );
    const firstStep = await host.runStep('ses_steps', false);
    assert.equal(firstStep.messages.length, 1);
    const secondStep = await host.runStep('ses_steps', false);
    assert.equal(secondStep.messages.length, 0);
    await host.invokeTool(
      TOOL_NAME,
      {
        action: 'update',
        patches: [{ id: 'one', content: 'Renamed first' }],
      },
      { sessionID: 'ses_steps' as never },
    );
    const changed = await host.runStep('ses_steps', false);
    assert.equal(changed.messages.length, 1);
    assert.match(changed.messages[0]?.text ?? '', /Renamed first/);
    assert.equal(controller.getItems('ses_steps')[0]?.content, 'Renamed first');
  });
});
