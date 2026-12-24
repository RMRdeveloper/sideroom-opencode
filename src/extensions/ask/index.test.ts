import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerAsk } from './index.ts';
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
