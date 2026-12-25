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

  it('handles RPC input edge cases, modified files, key clearing, and cleanup', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-e2e-rpc-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-e2e-rpc-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;

    try {
      const host = createFakeOpenCodeHost(root);
      const cleanup = await plugin.setup(host.ctx);

      assert.deepEqual(await host.invokeRpc('sideroom', 'tuiAttach', null), {
        ok: true,
      });
      assert.deepEqual(
        await host.invokeRpc('sideroom', 'tuiAttach', {
          clientId: 42,
          activeSessionID: false,
        }),
        { ok: true },
      );
      assert.deepEqual(await host.invokeRpc('sideroom', 'tuiDetach', null), {
        ok: true,
      });
      assert.deepEqual(await host.invokeRpc('sideroom', 'getBoard', null), {
        sessionID: '',
        items: [],
      });
      assert.deepEqual(
        await host.invokeRpc('sideroom', 'getPendingAsk', 42),
        { pending: null },
      );
      assert.deepEqual(await host.invokeRpc('sideroom', 'submitAsk', {}), {
        ok: false,
      });

      const initialModified = (await host.invokeRpc(
        'sideroom',
        'getModifiedFiles',
        { sessionID: 'ses_files' },
      )) as { sessionID: string; files: unknown[]; cwd: string };
      assert.equal(initialModified.sessionID, 'ses_files');
      assert.deepEqual(initialModified.files, []);
      assert.equal(initialModified.cwd, root);

      await host.runToolAfter({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_files' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'write_rpc' as never,
        input: { path: 'src/file.ts', content: 'export const x = 1;\n' },
        status: 'completed',
        result: { content: 'ok' },
      } as never);
      const modified = (await host.invokeRpc(
        'sideroom',
        'getModifiedFiles',
        { sessionID: 'ses_files' },
      )) as { files: Array<{ path: string }> };
      assert.deepEqual(
        modified.files.map((file) => file.path),
        [join(root, 'src', 'file.ts')],
      );
      assert.ok(
        host.rpcEvents.some(
          (event) =>
            event.name === 'filesUpdated'
            && (event.data as { sessionID?: string }).sessionID === 'ses_files',
        ),
      );

      assert.deepEqual(
        await host.invokeRpc('sideroom', 'clearModifiedFiles', {
          sessionID: 'ses_files',
        }),
        { ok: true },
      );
      const clearedModified = (await host.invokeRpc(
        'sideroom',
        'getModifiedFiles',
        { sessionID: 'ses_files' },
      )) as { files: unknown[] };
      assert.deepEqual(clearedModified.files, []);
      assert.ok(
        host.rpcEvents.filter((event) => event.name === 'filesUpdated').length
          >= 2,
      );

      const clearedKey = (await host.invokeRpc(
        'sideroom',
        'clearJevKey',
        {},
      )) as { status: string };
      assert.equal(clearedKey.status, 'noKey');
      const retried = (await host.invokeRpc(
        'sideroom',
        'retryJev',
        {},
      )) as { status: string };
      assert.equal(retried.status, 'noKey');

      await host.invokeRpc('sideroom', 'tuiAttach', {
        clientId: 'tui_cleanup',
        activeSessionID: 'ses_cleanup',
      });
      if (typeof cleanup === 'function') {
        await cleanup();
      }
      await assert.rejects(
        () =>
          Promise.race([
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
              { sessionID: 'ses_cleanup' as never },
            ),
            new Promise((_resolve, reject) => {
              setTimeout(() => {
                reject(new Error('ask stayed pending'));
              }, 200);
            }),
          ]),
        /interactive window/i,
      );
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

  it('gates apply_patch mutations with guidelines and rules end-to-end', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-e2e-patch-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-e2e-patch-cfg-'));
    const previousConfigDir = process.env.SIDEROOM_CONFIG_DIR;
    process.env.SIDEROOM_CONFIG_DIR = configDir;
    try {
      const host = createFakeOpenCodeHost(root);
      const cleanup = await plugin.setup(host.ctx);
      const patchText = [
        '*** Begin Patch',
        '*** Add File: src/patched.ts',
        '+export const bad: any = 1;',
        '*** End Patch',
      ].join('\n');

      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'apply_patch',
            codemode: false,
            sessionID: 'ses_patch' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_p1' as never,
            input: { patchText },
          }),
        /sideroom_guidelines/i,
      );

      const loaded = await host.invokeTool(
        'sideroom_guidelines',
        { path: 'src/patched.ts' },
        { sessionID: 'ses_patch' as never, id: 'call_g1' as never },
      );
      await host.runToolAfter({
        tool: 'sideroom_guidelines',
        codemode: false,
        sessionID: 'ses_patch' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_g1' as never,
        input: { path: 'src/patched.ts' },
        status: 'completed',
        result: loaded,
      });

      await assert.rejects(
        () =>
          host.runToolBefore({
            tool: 'apply_patch',
            codemode: false,
            sessionID: 'ses_patch' as never,
            agent: 'build' as never,
            messageID: 'msg_1' as never,
            id: 'call_p2' as never,
            input: { patchText },
          }),
        /explicit-any/i,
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
