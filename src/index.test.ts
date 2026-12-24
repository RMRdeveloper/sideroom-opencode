import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createFakeOpenCodeHost } from './shared/test-harness.ts';
import plugin from './index.ts';

describe('sideroom-opencode server plugin (end-to-end)', () => {
  it('registers all 11 skills, 3 tools, RPC contract, and full interactive lifecycle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-e2e-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-e2e-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;

    try {
      const host = createFakeOpenCodeHost(root);
      const cleanup = await plugin.setup(host.ctx);

      assert.equal(plugin.id, 'sideroom');
      assert.equal(host.skills.size, 11);
      assert.ok(host.tools.has('sideroom_guidelines'));
      assert.ok(host.tools.has('sideroom_todo'));
      assert.ok(host.tools.has('sideroom_ask'));
      assert.ok(host.rpcHandlers.has('sideroom'));

      await host.invokeRpc('sideroom', 'tuiAttach', { clientId: 'tui_1' });

      const proposed = await host.invokeTool(
        'sideroom_todo',
        {
          action: 'propose',
          items: [
            { id: 'design', content: 'Design API', status: 'in_progress' },
            { id: 'build', content: 'Build plugin', status: 'pending' },
          ],
        },
        { sessionID: 'ses_e2e' as never },
      );
      assert.match(String(proposed.content), /Board proposed/);

      const board = (await host.invokeRpc('sideroom', 'getBoard', {
        sessionID: 'ses_e2e',
      })) as { items: unknown[] };
      assert.equal(board.items.length, 2);
      assert.ok(
        host.rpcEvents.some((event) => event.name === 'boardUpdated'),
      );

      const askPromise = host.invokeTool(
        'sideroom_ask',
        {
          questions: [
            {
              id: 'scope',
              label: 'Scope',
              prompt: 'Ship all modules?',
              options: [
                { value: 'yes', label: 'Yes, all modules' },
                { value: 'minimal', label: 'Minimal subset' },
              ],
              recommendationIndex: 0,
            },
          ],
        },
        { sessionID: 'ses_e2e' as never },
      );

      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const pendingAsk = (await host.invokeRpc('sideroom', 'getPendingAsk', {
        sessionID: 'ses_e2e',
      })) as { pending?: { requestId: string } };
      assert.ok(pendingAsk.pending !== undefined);

      await host.invokeRpc('sideroom', 'submitAsk', {
        requestId: pendingAsk.pending.requestId,
        cancelled: false,
        answers: [
          {
            id: 'scope',
            value: 'yes',
            label: 'Yes, all modules',
            wasCustom: false,
            outOfScope: false,
            index: 1,
          },
        ],
      });

      const askResult = await askPromise;
      assert.match(String(askResult.content), /Yes, all modules/);

      const jevInitial = (await host.invokeRpc('sideroom', 'getJevState', {})) as {
        status: string;
        origin: string | null;
      };
      assert.equal(jevInitial.status, 'noKey');
      assert.equal(jevInitial.origin, null);
      assert.equal(
        Object.values(jevInitial).some((value) => value === undefined),
        false,
      );

      const jevAfterSet = (await host.invokeRpc('sideroom', 'setJevKey', {
        apiKey: 'ts_live_123456',
      })) as { status: string };
      assert.equal(jevAfterSet.status, 'ready');

      await host.invokeRpc('sideroom', 'tuiDetach', { clientId: 'tui_1' });
      await assert.rejects(
        () =>
          host.invokeTool(
            'sideroom_ask',
            {
              questions: [
                {
                  id: 'q',
                  prompt: 'Continue?',
                  options: [
                    { value: 'a', label: 'A' },
                    { value: 'b', label: 'B' },
                  ],
                  recommendationIndex: 0,
                },
              ],
            },
            { sessionID: 'ses_e2e' as never },
          ),
        /interactive window/i,
      );

      if (typeof cleanup === 'function') {
        await cleanup();
      }
    } finally {
      if (previousConfigDir === undefined) {
        delete process.env.SIDEROOM_CONFIG_DIR;
      } else {
        process.env.SIDEROOM_CONFIG_DIR = previousConfigDir;
      }
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('rejects ask and todo propose for sessions not visible in the TUI or owned by a parent session', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-e2e-gating-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-e2e-gating-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;

    try {
      const host = createFakeOpenCodeHost(root);
      const cleanup = await plugin.setup(host.ctx);
      await host.invokeRpc('sideroom', 'tuiAttach', {
        clientId: 'tui_gate',
        activeSessionID: 'ses_parent',
      });
      host.setSessionParent('ses_child', 'ses_parent');
      const askInput = {
        questions: [
          {
            id: 'scope',
            label: 'Scope',
            prompt: 'Ship all modules?',
            options: [
              { value: 'yes', label: 'Yes' },
              { value: 'no', label: 'No' },
            ],
            recommendationIndex: 0,
          },
        ],
      };
      await assert.rejects(
        () =>
          host.invokeTool('sideroom_ask', askInput, {
            sessionID: 'ses_other' as never,
          }),
        /interactive window/i,
      );
      await assert.rejects(
        () =>
          host.invokeTool(
            'sideroom_todo',
            {
              action: 'propose',
              items: [
                { id: 'a', content: 'Do the work', status: 'in_progress' },
              ],
            },
            { sessionID: 'ses_child' as never },
          ),
        /interactive window/i,
      );
      if (typeof cleanup === 'function') {
        await cleanup();
      }
    } finally {
      if (previousConfigDir === undefined) {
        delete process.env.SIDEROOM_CONFIG_DIR;
      } else {
        process.env.SIDEROOM_CONFIG_DIR = previousConfigDir;
      }
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('exposes strict configuration warnings over RPC', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-e2e-warn-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-e2e-warn-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;

    try {
      writeFileSync(
        join(configDir, 'sideroom.json'),
        JSON.stringify({ unknownTop: true }),
      );
      const host = createFakeOpenCodeHost(root);
      const cleanup = await plugin.setup(host.ctx);
      const payload = (await host.invokeRpc(
        'sideroom',
        'getConfigWarnings',
        {},
      )) as { readonly warnings?: readonly string[] };
      assert.ok(Array.isArray(payload.warnings));
      assert.ok(
        payload.warnings.includes('Unknown sideroom.json key: unknownTop'),
      );
      if (typeof cleanup === 'function') {
        await cleanup();
      }
    } finally {
      if (previousConfigDir === undefined) {
        delete process.env.SIDEROOM_CONFIG_DIR;
      } else {
        process.env.SIDEROOM_CONFIG_DIR = previousConfigDir;
      }
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
