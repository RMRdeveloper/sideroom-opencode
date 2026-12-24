import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerPersona } from './index.ts';
import { PERSONA_HEADING } from './prompt.ts';

describe('persona extension', () => {
  it('appends the Sideroom voice once to system prompt context', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    await registerPersona(host.ctx);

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
    assert.ok(system[0]?.text.includes(PERSONA_HEADING));
  });
});
