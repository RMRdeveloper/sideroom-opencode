import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  it('emits questionnaire review notes through the review bus instead of buffering them', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-ask-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-jev-ask-cfg-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const controller = await registerJev(host.ctx, bus, {
        configDir,
        env: {},
        loadSettings: () => ({
          ...DEFAULT_SIDEROOM_SETTINGS,
          jev: { ...DEFAULT_SIDEROOM_SETTINGS.jev, reviewQuestions: true },
        }),
        transport: async (request) => {
          const payload = JSON.parse(request.body) as {
            readonly model: string;
            readonly questions: Record<string, unknown>;
          };
          const answers: Record<string, { noul: number }> = {};
          for (const key of Object.keys(payload.questions)) {
            answers[key] = { noul: 0.95 };
          }
          return {
            status: 200,
            text: JSON.stringify({ model: payload.model, answers }),
          };
        },
      });
      controller.setApiKey('ts_test_key_1234567890');
      await host.runToolAfter({
        tool: 'sideroom_ask',
        codemode: false,
        sessionID: 'ses_ask' as never,
        agent: 'build' as never,
        messageID: 'msg_ask' as never,
        id: 'call_ask' as never,
        input: {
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
        },
        status: 'completed',
        result: {
          content: 'ok',
          metadata: { cancelled: false, questions: [], answers: [] },
        },
      });
      await bus.waitForSettle('ses_ask');
      assert.equal(bus.hasPendingJevNotes('ses_ask'), false);
      assert.equal(bus.hasPendingReviewNotes('ses_ask'), true);
      const notes = bus.pullReviewNotes('ses_ask');
      assert.equal(notes.length, 1);
      assert.match(notes[0] ?? '', /sideroom_ask/);
      controller.clearApiKey();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('registers /jev with status, help, and unknown-argument handling', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-cmd-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-jev-cmd-cfg-'));
    try {
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      const controller = await registerJev(host.ctx, bus, {
        configDir,
        env: {},
      });
      assert.ok(host.commands.has('jev'));
      await host.invokeCommand('jev', { sessionID: 'ses_cmd', text: '' });
      const statusCall = host.syntheticCalls.at(-1);
      assert.ok(statusCall !== undefined);
      assert.equal(statusCall.resume, false);
      assert.equal(statusCall.description, 'Jev status');
      assert.match(statusCall.text, /Jev review/);
      assert.match(statusCall.text, /key source: missing/);
      assert.match(statusCall.text, /status: noKey/);
      assert.match(statusCall.text, /calls: 0/);
      assert.match(statusCall.text, /hint: store a key with F10/);

      controller.setApiKey('ts_test_key_1234567890');
      await host.invokeCommand('jev', { sessionID: 'ses_cmd', text: 'status' });
      const configured = host.syntheticCalls.at(-1)?.text ?? '';
      assert.match(configured, /key source: sideroom\.json/);
      assert.match(configured, /status: ready/);

      await host.invokeCommand('jev', { sessionID: 'ses_cmd', text: 'help' });
      assert.match(host.syntheticCalls.at(-1)?.text ?? '', /\/jev status/);
      await assert.rejects(
        () =>
          host.invokeCommand('jev', { sessionID: 'ses_cmd', text: 'bogus' }),
        /Unknown \/jev argument/,
      );
      controller.clearApiKey();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('reviews a plan reply in plan mode and steers once per distinct plan', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-plan-'));
    const configDir = mkdtempSync(join(tmpdir(), 'sideroom-jev-plan-cfg-'));
    try {
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(
        join(root, 'src', 'design.ts'),
        'export const existing = 1;\n',
      );
      const host = createFakeOpenCodeHost(root);
      const bus = createSideroomBus();
      let transportCalls = 0;
      let lastPayload:
        | {
          readonly questions: Record<string, unknown>;
          readonly state: {
            readonly plan?: { readonly text?: string };
            readonly files?: readonly unknown[];
          };
        }
        | undefined;
      const controller = await registerJev(host.ctx, bus, {
        configDir,
        env: {},
        transport: async (request) => {
          transportCalls += 1;
          const payload = JSON.parse(request.body) as {
            readonly model: string;
            readonly questions: Record<string, unknown>;
            readonly state: {
              readonly plan?: { readonly text?: string };
              readonly files?: readonly unknown[];
            };
          };
          lastPayload = payload;
          const answers: Record<string, { noul: number }> = {};
          for (const key of Object.keys(payload.questions)) {
            answers[key] = {
              noul:
                key === 'plan-verification' || key === 'would-reject'
                  ? 0.95
                  : 0.1,
            };
          }
          return {
            status: 200,
            text: JSON.stringify({ model: payload.model, answers }),
          };
        },
      });
      controller.setApiKey('ts_test_key_1234567890');
      host.setSessionContext('ses_plan', [
        {
          type: 'assistant',
          agent: 'plan',
          content: [
            {
              type: 'text',
              text: 'Plan: update src/design.ts and verify with npm test.',
            },
          ],
        },
      ]);
      await host.runIdle('ses_plan');
      assert.equal(transportCalls, 1);
      assert.ok(lastPayload !== undefined);
      assert.ok('plan-verification' in lastPayload.questions);
      assert.match(lastPayload.state.plan?.text ?? '', /src\/design\.ts/);
      assert.equal(lastPayload.state.files?.length, 1);
      const steer = host.syntheticCalls.at(-1);
      assert.ok(steer !== undefined);
      assert.equal(steer.resume, true);
      assert.match(steer.text, /Jev plan review/);
      assert.match(steer.text, /plan-verification/);

      await host.runIdle('ses_plan');
      assert.equal(transportCalls, 1);

      controller.retry();
      await host.runIdle('ses_plan');
      assert.equal(transportCalls, 2);
      controller.clearApiKey();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
