import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { ASK_PROMPT_HEADING, registerAsk } from './index.ts';
import { TOOL_NAME, UI_UNAVAILABLE } from './model.ts';

describe('ask extension (OpenCode v2)', () => {
  it('fails fast with UI_UNAVAILABLE when no interactive TUI is attached', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    await registerAsk(host.ctx, {
      isInteractive: () => false,
      onAskRequested: () => {},
      onAskResolved: () => {},
    });

    await assert.rejects(
      () =>
        host.invokeTool(TOOL_NAME, {
          questions: [
            {
              id: 'db',
              label: 'Database',
              prompt: 'Which database should store sessions?',
              options: [
                { value: 'sqlite', label: 'SQLite' },
                { value: 'postgres', label: 'PostgreSQL' },
              ],
              recommendationIndex: 0,
            },
          ],
        }),
      { message: UI_UNAVAILABLE },
    );
  });

  it('delivers questionnaire to TUI and resolves with formatted answers and note', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const requested: Array<{ readonly requestId: string; readonly sessionID: string }> = [];
    const resolved: string[] = [];

    const controller = await registerAsk(host.ctx, {
      isInteractive: () => true,
      onAskRequested: (payload) => {
        requested.push({
          requestId: payload.requestId,
          sessionID: payload.sessionID,
        });
      },
      onAskResolved: (payload) => {
        resolved.push(payload.requestId);
      },
    });

    const pendingPromise = host.invokeTool(
      TOOL_NAME,
      {
        questions: JSON.stringify([
          {
            id: 'auth',
            label: 'Auth',
            prompt: 'How should users sign in?',
            options: [
              { value: 'oauth', label: 'OAuth' },
              { value: 'magic', label: 'Magic link' },
            ],
            recommendationIndex: 0,
          },
        ]),
      },
      { sessionID: 'ses_ask' as never },
    );

    assert.equal(requested.length, 1);
    const requestId = requested[0]?.requestId ?? '';
    assert.ok(controller.getPending('ses_ask') !== undefined);

    controller.submit({
      requestId,
      cancelled: false,
      note: 'Keep Google first',
      answers: [
        {
          id: 'auth',
          value: 'oauth',
          label: 'OAuth',
          wasCustom: false,
          outOfScope: false,
          index: 1,
        },
      ],
    });

    const result = await pendingPromise;
    assert.match(String(result.content), /Auth: user selected: 1\. OAuth/);
    assert.match(String(result.content), /Note: Keep Google first/);
    assert.deepEqual(resolved, [requestId]);
    assert.equal(controller.getPending('ses_ask'), undefined);
  });

  it('rejects invalid recommendation contracts before prompting TUI', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    let prompted = false;
    await registerAsk(host.ctx, {
      isInteractive: () => true,
      onAskRequested: () => {
        prompted = true;
      },
      onAskResolved: () => {},
    });

    await assert.rejects(
      () =>
        host.invokeTool(TOOL_NAME, {
          questions: [
            {
              id: 'q1',
              prompt: 'Pick one',
              options: [
                { value: 'a', label: 'A' },
                { value: 'b', label: 'B' },
              ],
            },
          ],
        }),
      /recommendationIndex/,
    );
    assert.equal(prompted, false);
  });
});

describe('ask controller lifecycle and validation', () => {
  const questionInput = (id = 'q', value = 'a') => ({
    questions: [
      {
        id,
        label: id,
        prompt: 'Pick one',
        options: [
          { value, label: `Option ${value.toUpperCase()}` },
          { value: 'b', label: 'Option B' },
        ],
        recommendationIndex: 0,
      },
    ],
  });

  it('adds the prompt, handles async interaction, and completes with metadata', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const requested: Array<{ readonly requestId: string }> = [];
    const resolved: string[] = [];
    const completed: Array<{ readonly questions: readonly unknown[]; readonly result: unknown }> = [];
    let interactive = false;
    const controller = await registerAsk(host.ctx, {
      isInteractive: async () => interactive,
      onAskRequested: (payload) => {
        requested.push(payload);
      },
      onAskResolved: (payload) => {
        resolved.push(payload.requestId);
      },
      onAskCompleted: (payload) => {
        completed.push(payload);
      },
    });
    const system: Array<{ readonly text?: string }> = [];
    for (let index = 0; index < 2; index += 1) {
      await host.runSessionHook('context', {
        sessionID: 'ses_1',
        agent: 'build',
        model: { id: 'm', providerID: 'p' },
        system,
        messages: [],
        options: {},
        tools: {},
      } as never);
    }
    assert.equal(system.length, 1);
    assert.ok((system[0]?.text ?? '').includes(ASK_PROMPT_HEADING));

    await assert.rejects(
      () =>
        host.invokeTool(TOOL_NAME, questionInput(), {
          sessionID: 'ses_async' as never,
        }),
      { message: UI_UNAVAILABLE },
    );
    assert.equal(requested.length, 0);

    interactive = true;
    await assert.rejects(
      () =>
        host.invokeTool(TOOL_NAME, { questions: [] }, {
          sessionID: 'ses_invalid' as never,
        }),
      /No questions were sent/,
    );
    assert.equal(requested.length, 0);

    const pending = host.invokeTool(TOOL_NAME, questionInput('one'), {
      sessionID: 'ses_flow' as never,
      id: 'call_1' as never,
    });
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    assert.equal(requested.length, 1);
    const firstId = requested[0]?.requestId ?? '';
    assert.equal(controller.getPending('ses_flow')?.requestId, firstId);
    assert.equal(controller.getPending('unknown'), undefined);
    assert.equal(controller.submit({ requestId: 'missing', cancelled: true }), false);

    const replacement = host.invokeTool(TOOL_NAME, questionInput('two', 'b'), {
      sessionID: 'ses_flow' as never,
      id: 'call_2' as never,
    });
    await assert.rejects(pending, /User cancelled/);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    assert.equal(resolved.length, 1);
    assert.equal(requested.length, 2);
    const secondId = requested[1]?.requestId ?? '';
    assert.notEqual(secondId, firstId);
    assert.equal(controller.getPending('ses_flow')?.requestId, secondId);

    assert.equal(
      controller.submit({
        requestId: secondId,
        cancelled: false,
        note: '   ',
        answers: [
          {
            id: 'two',
            value: 'b',
            label: 'Option B',
            wasCustom: false,
            outOfScope: false,
            index: 1,
          },
        ],
      }),
      true,
    );
    const result = await replacement;
    assert.match(String(result.content), /two: user selected: 1\. Option B/);
    assert.doesNotMatch(String(result.content), /Note:/);
    assert.equal(completed.length, 1);
    assert.equal(completed[0]?.questions.length, 1);
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        (result as { metadata?: Record<string, unknown> }).metadata ?? {},
        'note',
      ),
      false,
    );
    assert.equal(resolved.length, 2);
    assert.equal(controller.getPending('ses_flow'), undefined);
  });

  it('rejects cancelled and aborted submissions without completing the ask', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    const requested: Array<{ readonly requestId: string }> = [];
    const resolved: string[] = [];
    const completed: unknown[] = [];
    const controller = await registerAsk(host.ctx, {
      isInteractive: () => true,
      onAskRequested: (payload) => {
        requested.push(payload);
      },
      onAskResolved: (payload) => {
        resolved.push(payload.requestId);
      },
      onAskCompleted: (payload) => {
        completed.push(payload);
      },
    });

    const cancelled = host.invokeTool(TOOL_NAME, questionInput(), {
      sessionID: 'ses_cancel' as never,
      id: 'call_cancel' as never,
    });
    const cancelId = requested.at(-1)?.requestId ?? '';
    assert.equal(controller.submit({ requestId: cancelId, cancelled: true }), true);
    await assert.rejects(cancelled, /User cancelled/);
    assert.equal(controller.getPending('ses_cancel'), undefined);
    assert.equal(completed.length, 0);
    assert.equal(resolved.at(-1), cancelId);

    const abortController = new AbortController();
    const aborted = host.invokeTool(TOOL_NAME, questionInput(), {
      sessionID: 'ses_abort' as never,
      id: 'call_abort' as never,
      signal: abortController.signal,
    });
    abortController.abort();
    await assert.rejects(aborted, /User cancelled/);
    assert.equal(controller.getPending('ses_abort'), undefined);
    assert.equal(completed.length, 0);

    const requestedBefore = requested.length;
    const resolvedBefore = resolved.length;
    await assert.rejects(
      () =>
        host.invokeTool(TOOL_NAME, questionInput(), {
          sessionID: 'ses_pre_abort' as never,
          id: 'call_pre_abort' as never,
          signal: AbortSignal.abort(),
        }),
      /User cancelled/,
    );
    assert.equal(requested.length, requestedBefore);
    assert.equal(resolved.length, resolvedBefore);
  });
});
