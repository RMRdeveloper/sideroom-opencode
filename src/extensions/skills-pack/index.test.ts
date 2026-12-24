import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerPackagedSkills } from './index.ts';

describe('skills-pack extension', () => {
  it('registers all 12 packaged Sideroom skills with autoinvoke flags respected', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    await registerPackagedSkills(host.ctx);

    assert.equal(host.skills.size, 12);
    const guidelines = host.skills.get('sideroom-guidelines');
    assert.ok(guidelines !== undefined);
    assert.equal(guidelines.autoinvoke, false);

    const improve = host.skills.get('sideroom-improve-architecture');
    assert.ok(improve !== undefined);
    assert.equal(improve.autoinvoke, false);

    const grill = host.skills.get('sideroom-grill');
    assert.ok(grill !== undefined);
    assert.equal(grill.autoinvoke, true);
    assert.match(grill.content, /sideroom_ask/);
  });

  it('does not overwrite an existing project or user skill with the same id', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    host.skills.set('sideroom-grill', {
      id: 'sideroom-grill' as never,
      name: 'sideroom-grill' as never,
      description: 'Custom project override',
      autoinvoke: true,
      path: '/tmp/project/.opencode/skills/sideroom-grill/SKILL.md' as never,
      content: 'Custom body',
    });

    await registerPackagedSkills(host.ctx);
    assert.equal(
      host.skills.get('sideroom-grill')?.description,
      'Custom project override',
    );
  });
});
