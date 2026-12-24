import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { registerVisualContext } from './index.ts';
import { VISUAL_SETUP_TOOL } from './setup.ts';

describe('visual-context extension (OpenCode v2)', () => {
  it('discovers child web projects via sideroom_visual_setup and injects pending selections into user prompt', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-visual-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-visual-cfg-'));
    try {
      mkdirSync(join(root, 'web', 'src'), { recursive: true });
      writeFileSync(
        join(root, 'web', 'package.json'),
        JSON.stringify({ name: 'web', devDependencies: { vite: '^6.0.0' } }),
      );
      writeFileSync(
        join(root, 'web', 'vite.config.ts'),
        'import { defineConfig } from "vite";\nexport default defineConfig({});\n',
      );
      writeFileSync(
        join(root, 'web', 'src', 'Hero.tsx'),
        'export function Hero() {\n  return <button className="cta-primary">Start now</button>;\n}\n',
      );

      const host = createFakeOpenCodeHost(root);
      const controller = await registerVisualContext(host.ctx, {
        configDir,
        onVisualUpdated: () => {},
      });

      const discovered = await host.invokeTool(
        VISUAL_SETUP_TOOL,
        { action: 'discover' },
        { sessionID: 'ses_v1' as never },
      );
      assert.match(String(discovered.content), /web/);

      await controller.receiveSelection('ses_v1', {
        id: 'sel_1',
        page: 'http://localhost:5173/',
        element: {
          tag: 'button',
          elementId: '',
          classes: ['cta-primary'],
        },
        text: 'Start now',
        ancestors: [],
      });

      const stateBefore = await controller.getState('ses_v1');
      assert.equal(stateBefore.pending.length, 1);

      const promptEvent = {
        sessionID: 'ses_v1',
        messageID: 'msg_1',
        prompt: { text: 'Make this button larger' },
        delivery: 'queue',
      };
      await host.runSessionHook('prompt', promptEvent as never);

      assert.match(promptEvent.prompt.text, /Make this button larger/);
      assert.match(promptEvent.prompt.text, /Start now/);
      assert.match(promptEvent.prompt.text, /Hero\.tsx/);

      const stateAfter = await controller.getState('ses_v1');
      assert.equal(stateAfter.pending.length, 0);

      await controller.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
