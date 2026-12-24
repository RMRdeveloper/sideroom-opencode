import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerExplain } from './index.ts';
import { EXPLAIN_REMINDER_HEADING } from './prompt.ts';

describe('explain extension', () => {
  it('appends the walkthrough invitation reminder idempotently', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    await registerExplain(host.ctx);

    const system: SystemPart[] = [];
    const event = {
      sessionID: 'ses_1',
      agent: 'build',
      model: { id: 'm', providerID: 'p' },
      system,
      messages: [],
      options: {},
      tools: {},
    };
    await host.runSessionHook('context', event as never);
    await host.runSessionHook('context', event as never);

    assert.equal(system.length, 1);
    assert.ok(system[0]?.text.includes(EXPLAIN_REMINDER_HEADING));
  });
});
