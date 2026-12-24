import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { SystemPart } from '@opencode/ai/effect';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerMonorepoSkills } from './index.ts';
import { MONOREPO_SKILLS_NOTE_HEADING } from './prompt.ts';

describe('monorepo-skills extension', () => {
  it('discovers child skills under .opencode/skills, .agents/skills, and .pi/skills and appends location note', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-monorepo-'));
    try {
      const apiSkill = join(
        root,
        'packages/api/.opencode/skills/api-deploy/SKILL.md',
      );
      mkdirSync(join(root, 'packages/api/.opencode/skills/api-deploy'), {
        recursive: true,
      });
      writeFileSync(
        apiSkill,
        '---\nname: api-deploy\ndescription: Deploy the API service\n---\nRun deploy.\n',
      );

      const webSkill = join(
        root,
        'packages/web/.agents/skills/web-lint/SKILL.md',
      );
      mkdirSync(join(root, 'packages/web/.agents/skills/web-lint'), {
        recursive: true,
      });
      writeFileSync(
        webSkill,
        '---\nname: web-lint\ndescription: Lint web frontend\n---\nRun lint.\n',
      );

      const host = createFakeOpenCodeHost(root);
      await registerMonorepoSkills(host.ctx);

      assert.ok(host.skills.has('api-deploy'));
      assert.ok(host.skills.has('web-lint'));

      const system: SystemPart[] = [];
      await host.runSessionHook('context', {
        sessionID: 'ses_1',
        agent: 'build',
        model: { id: 'm', providerID: 'p' },
        system,
        messages: [],
        options: {},
        tools: {},
      } as never);

      assert.equal(system.length, 1);
      assert.ok(system[0]?.text.includes(MONOREPO_SKILLS_NOTE_HEADING));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not add location note when no child skills exist', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-monorepo-empty-'));
    try {
      const host = createFakeOpenCodeHost(root);
      await registerMonorepoSkills(host.ctx);

      assert.equal(host.skills.size, 0);
      const system: SystemPart[] = [];
      await host.runSessionHook('context', {
        sessionID: 'ses_1',
        agent: 'build',
        model: { id: 'm', providerID: 'p' },
        system,
        messages: [],
        options: {},
        tools: {},
      } as never);
      assert.equal(system.length, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
