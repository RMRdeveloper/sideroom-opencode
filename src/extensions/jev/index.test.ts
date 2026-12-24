import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSideroomBus } from '../../shared/bus.ts';
import { DEFAULT_SIDEROOM_SETTINGS } from '../../shared/config.ts';
import { createFakeOpenCodeHost } from '../../shared/test-harness.ts';
import { JEV_STATUS } from './guard.ts';
import { registerJev } from './index.ts';
import { GATE_RULE_ID } from './model.ts';

describe('jev extension (OpenCode v2)', () => {
  it('stays quiet when no API key is configured and runs semantic review when key is set', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-jev-cfg-'));
    try {
      const target = join(root, 'service.ts');
      writeFileSync(
        target,
        'export function load(input: string) {\n  if (input.length > 0) {\n    return input;\n  }\n  return "";\n}\n',
      );
      let transportCalls = 0;
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();

      const controller = await registerJev(host.ctx, bus, {
        configDir,
        env: {},
        loadSettings: () => DEFAULT_SIDEROOM_SETTINGS,
        transport: async (request) => {
          transportCalls += 1;
          const payload = JSON.parse(request.body) as {
            readonly model: string;
            readonly questions: Record<string, unknown>;
          };
          const answers: Record<string, { noul: number }> = {};
          for (const key of Object.keys(payload.questions)) {
            answers[key] = {
              noul: key === GATE_RULE_ID || key === 'guard-clauses' ? 0.92 : 0.1,
            };
          }
          return {
            status: 200,
            text: JSON.stringify({ model: payload.model, answers }),
          };
        },
      });

      assert.equal(controller.getSnapshot().status, JEV_STATUS.noKey);

      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_1' as never,
        input: {
          path: 'service.ts',
          content: 'export function load(input: string) {\n  return input;\n}\n',
        },
      });
      await host.runToolAfter({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_1' as never,
        id: 'call_1' as never,
        input: { path: 'service.ts' },
        status: 'completed',
        result: { content: 'ok' },
      });
      assert.equal(transportCalls, 0);

      controller.setApiKey('ts_test_key_1234567890');
      assert.equal(controller.getSnapshot().status, JEV_STATUS.ready);

      const updatedSource =
        'export function load(input: string) {\n  if (input) {\n    if (input.length > 2) {\n      return input.trim();\n    }\n  }\n  return null;\n}\n';
      await host.runToolBefore({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_2' as never,
        id: 'call_2' as never,
        input: {
          path: 'service.ts',
          content: updatedSource,
        },
      });
      writeFileSync(target, updatedSource);
      await host.runToolAfter({
        tool: 'write',
        codemode: false,
        sessionID: 'ses_1' as never,
        agent: 'build' as never,
        messageID: 'msg_2' as never,
        id: 'call_2' as never,
        input: { path: 'service.ts' },
        status: 'completed',
        result: { content: 'ok' },
      });

      await bus.waitForSettle('ses_1');
      assert.equal(transportCalls, 1);
      assert.equal(controller.getSnapshot().calls, 1);
      assert.equal(bus.hasPendingJevNotes('ses_1'), true);
      const batch = bus.pullJevNotes('ses_1');
      assert.ok(batch !== undefined);
      assert.match(batch.text, /service\.ts/);
      batch.confirmDelivered();
      assert.equal(bus.hasPendingJevNotes('ses_1'), false);

      controller.clearApiKey();
      assert.equal(controller.getSnapshot().status, JEV_STATUS.noKey);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
