import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createSideroomBus, type SideroomBus } from '../../shared/bus.ts';
import {
  DEFAULT_SIDEROOM_SETTINGS,
  type JevSettings,
  type SideroomSettings,
} from '../../shared/config.ts';
import type {
  SessionEvent,
  SessionEventHandler,
  SessionEvents,
} from '../../shared/session-events.ts';
import {
  createFakeOpenCodeHost,
  type FakeOpenCodeHost,
} from '../../shared/test-harness.ts';
import type { JevHttpRequest, JevHttpResponse, JevTransport } from './client.ts';
import {
  createJevGlobalState,
  guardStatus,
  JEV_STATUS,
  registerJevGuard,
  resetJevGlobal,
  shouldCallJev,
  syncKeyFingerprint,
  type JevGlobalState,
} from './guard.ts';
import { keyFingerprint } from './key.ts';
import { GATE_RULE_ID, type JevNote } from './model.ts';

interface RequestPayload {
  readonly model?: string;
  readonly questions: Record<string, unknown>;
  readonly state: unknown;
}

type GuardHandler = (
  request: JevHttpRequest,
  payload: RequestPayload,
) => Promise<JevHttpResponse> | JevHttpResponse;

interface ResponseOptions {
  readonly gate?: number;
  readonly model?: string;
  readonly omitModel?: boolean;
  readonly status?: number;
}

function responseWith(
  high: Record<string, number> | ((payload: RequestPayload) => Record<string, number>),
  options: ResponseOptions = {},
): GuardHandler {
  return (request, payload) => {
    const probabilities =
      typeof high === 'function' ? high(payload) : high;
    const answers: Record<string, { readonly noul: number }> = {};
    for (const key of Object.keys(payload.questions)) {
      const probability =
        key === GATE_RULE_ID
          ? (options.gate ?? 0.95)
          : (probabilities[key] ?? 0.1);
      answers[key] = { noul: probability };
    }
    const envelope: Record<string, unknown> = { answers };
    if (options.omitModel !== true) {
      envelope.model = options.model ?? payload.model;
    }
    return {
      status: options.status ?? 200,
      text: JSON.stringify(envelope),
    };
  };
}

function payloadFor(request: JevHttpRequest): RequestPayload {
  return JSON.parse(request.body) as RequestPayload;
}

interface GuardEnv {
  readonly root: string;
  readonly host: FakeOpenCodeHost;
  readonly bus: SideroomBus;
  readonly globalState: JevGlobalState;
  readonly apiKey: { value: string | undefined };
  readonly settings: { value: SideroomSettings };
  readonly requests: JevHttpRequest[];
  reportCount: number;
  readonly controller: { cancelAll: () => void; resetAll: () => void };
}

async function createGuard(options: {
  readonly settings?: Partial<JevSettings>;
  readonly apiKey?: string;
  readonly handler?: GuardHandler;
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly isSubagent?: (sessionID: string) => Promise<boolean>;
  readonly useDefaultSettings?: boolean;
} = {}): Promise<GuardEnv> {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-guard-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  const host = createFakeOpenCodeHost(root);
  const bus = createSideroomBus();
  const globalState = createJevGlobalState();
  const apiKey = { value: options.apiKey };
  const settings = {
    value: {
      ...DEFAULT_SIDEROOM_SETTINGS,
      jev: {
        ...DEFAULT_SIDEROOM_SETTINGS.jev,
        ...(options.settings ?? {}),
      },
    },
  };
  const requests: JevHttpRequest[] = [];
  const env = {
    root,
    host,
    bus,
    globalState,
    apiKey,
    settings,
    requests,
    reportCount: 0,
    controller: { cancelAll: () => {}, resetAll: () => {} },
  };
  const responseHandler =
    options.handler ?? responseWith({});
  const transport: JevTransport = async (request) => {
    requests.push(request);
    return responseHandler(request, payloadFor(request));
  };
  const controller = await registerJevGuard(host.ctx, bus, globalState, {
    apiKey: () => apiKey.value,
    transport,
    report: () => {
      env.reportCount += 1;
    },
    loadSettings:
      options.useDefaultSettings === true ? undefined : () => settings.value,
    sessionEvents: options.sessionEvents,
    isSessionRunning: options.isSessionRunning,
    isSubagent: options.isSubagent,
  });
  Object.assign(env.controller, controller);
  return env;
}

function cleanup(env: GuardEnv): void {
  rmSync(env.root, { recursive: true, force: true });
}

async function withGuard(
  options: Parameters<typeof createGuard>[0],
  run: (env: GuardEnv) => Promise<void> | void,
): Promise<void> {
  const env = await createGuard(options);
  try {
    await run(env);
  } finally {
    cleanup(env);
  }
}

interface ToolOptions {
  readonly tool?: string;
  readonly id?: string;
  readonly sessionID?: string;
  readonly input?: unknown;
  readonly status?: 'completed' | 'error';
  readonly result?: {
    readonly content?: string;
    readonly metadata?: Record<string, unknown>;
  };
}

async function beforeTool(
  env: GuardEnv,
  options: ToolOptions = {},
): Promise<void> {
  await env.host.runToolBefore({
    tool: options.tool ?? 'write',
    codemode: false,
    sessionID: (options.sessionID ?? 'ses_1') as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: (options.id ?? 'call_1') as never,
    input: options.input ?? {
      path: 'src/app.ts',
      content: 'export const value = 1;\n',
    },
  } as never);
}

async function afterTool(
  env: GuardEnv,
  options: ToolOptions = {},
): Promise<void> {
  await env.host.runToolAfter({
    tool: options.tool ?? 'write',
    codemode: false,
    sessionID: (options.sessionID ?? 'ses_1') as never,
    agent: 'build' as never,
    messageID: 'msg_1' as never,
    id: (options.id ?? 'call_1') as never,
    input: options.input ?? { path: 'src/app.ts' },
    status: options.status ?? 'completed',
    result: options.result ?? { content: 'ok' },
  } as never);
}

async function prompt(env: GuardEnv, sessionID = 'ses_1'): Promise<void> {
  await env.host.runSessionHook('prompt', {
    sessionID: sessionID as never,
  } as never);
}

async function completeWrite(
  env: GuardEnv,
  options: {
    readonly path: string;
    readonly content: string;
    readonly id?: string;
    readonly sessionID?: string;
    readonly previous?: string;
  },
): Promise<void> {
  await beforeTool(env, {
    id: options.id ?? 'write_1',
    sessionID: options.sessionID,
    input: {
      path: options.path,
      content: options.content,
    },
  });
  const filePath = join(env.root, options.path);
  mkdirSync(join(env.root, options.path, '..'), { recursive: true });
  writeFileSync(filePath, options.content);
  await afterTool(env, {
    id: options.id ?? 'write_1',
    sessionID: options.sessionID,
    input: { path: options.path },
  });
}

function tick(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function createFakeEvents(): {
  readonly events: SessionEvents;
  emit: (type: string, sessionID: string | undefined) => Promise<void>;
} {
  const handlers = new Map<string, SessionEventHandler[]>();
  return {
    events: {
      on(type, handler) {
        const existing = handlers.get(type);
        if (existing === undefined) {
          handlers.set(type, [handler]);
        } else {
          existing.push(handler);
        }
      },
      isRunning() {
        return false;
      },
      dispose() {
        handlers.clear();
      },
    },
    async emit(type, sessionID) {
      const event: SessionEvent = { type, sessionID, data: undefined };
      for (const handler of handlers.get(type) ?? []) {
        await handler(event);
      }
    },
  };
}

function note(path: string, ruleId: string): JevNote {
  return {
    path,
    ruleId,
    probability: 0.9,
    model: 'jev-test',
    dependencies: [],
  };
}

describe('jev guard global state', () => {
  it('creates, resets, and derives guard status', () => {
    const state = createJevGlobalState();
    assert.equal(state.halted, undefined);
    assert.equal(state.transientFailures, 0);
    assert.equal(state.rateLimitedThisTurn, false);
    assert.equal(state.lastModel, undefined);
    assert.equal(state.lastKeyFingerprint, undefined);
    assert.equal(state.calls, 0);
    assert.deepEqual(state.metrics.snapshot(), { rules: {} });

    state.halted = JEV_STATUS.auth;
    state.transientFailures = 2;
    state.rateLimitedThisTurn = true;
    state.lastModel = 'jev-model';
    state.calls = 3;
    assert.equal(guardStatus(state), JEV_STATUS.auth);
    assert.equal(shouldCallJev(state), false);

    resetJevGlobal(state);
    assert.equal(state.halted, undefined);
    assert.equal(state.transientFailures, 0);
    assert.equal(state.rateLimitedThisTurn, false);
    assert.equal(state.lastModel, 'jev-model');
    assert.equal(state.calls, 3);
    assert.equal(guardStatus(state), JEV_STATUS.ready);
    assert.equal(shouldCallJev(state), true);

    state.rateLimitedThisTurn = true;
    assert.equal(guardStatus(state), JEV_STATUS.rateLimited);
    assert.equal(shouldCallJev(state), false);
    state.rateLimitedThisTurn = false;
    state.transientFailures = 1;
    assert.equal(guardStatus(state), JEV_STATUS.unavailable);
    assert.equal(shouldCallJev(state), true);
    state.transientFailures = 3;
    assert.equal(shouldCallJev(state), false);
  });

  it('tracks key fingerprints and clears auth halts only for a different key', () => {
    const state = createJevGlobalState();
    const first = 'ts_first';
    syncKeyFingerprint(state, undefined);
    assert.equal(state.lastKeyFingerprint, undefined);

    state.halted = JEV_STATUS.auth;
    state.transientFailures = 2;
    syncKeyFingerprint(state, undefined);
    assert.equal(state.halted, JEV_STATUS.auth);
    assert.equal(state.lastKeyFingerprint, undefined);

    syncKeyFingerprint(state, first);
    assert.equal(state.lastKeyFingerprint, keyFingerprint(first));
    assert.equal(state.halted, JEV_STATUS.auth);
    assert.equal(state.transientFailures, 2);

    syncKeyFingerprint(state, first);
    assert.equal(state.halted, JEV_STATUS.auth);
    assert.equal(state.transientFailures, 2);

    syncKeyFingerprint(state, 'ts_second');
    assert.equal(state.halted, undefined);
    assert.equal(state.transientFailures, 0);
    assert.equal(state.lastKeyFingerprint, keyFingerprint('ts_second'));

    const quota = createJevGlobalState();
    quota.halted = JEV_STATUS.quota;
    quota.transientFailures = 1;
    syncKeyFingerprint(quota, first);
    assert.equal(quota.halted, JEV_STATUS.quota);
    assert.equal(quota.transientFailures, 1);
    syncKeyFingerprint(quota, 'ts_second');
    assert.equal(quota.halted, JEV_STATUS.quota);
    assert.equal(quota.transientFailures, 1);

    const healthy = createJevGlobalState();
    healthy.transientFailures = 2;
    syncKeyFingerprint(healthy, first);
    assert.equal(healthy.halted, undefined);
    assert.equal(healthy.transientFailures, 2);
  });
});

describe('jev guard code reviews', () => {
  it('buffers sorted notes, tracks reviewed files, and filters already-noted findings', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { maxNotes: 2 },
        handler: responseWith(
          {
            'guard-clauses': 0.85,
            'fail-fast': 0.95,
            'command-query': 0.9,
          },
          { model: 'jev-sample' },
        ),
      },
      async (env) => {
        const firstContent = 'export const a = 1;\nexport const b = 2;\n';
        await completeWrite(env, {
          path: 'src/a.ts',
          content: firstContent,
          id: 'write_1',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        const firstRequest = env.requests[0];
        assert.ok(firstRequest !== undefined);
        assert.equal(firstRequest.apiKey, 'ts_key');
        assert.ok(firstRequest.signal !== undefined);
        const firstPayload = payloadFor(firstRequest);
        assert.equal(firstPayload.model, env.settings.value.jev.model);
        const state = firstPayload.state as {
          readonly file: { readonly path: string };
          readonly change: { readonly kind: string; readonly addedLines: readonly string[] };
        };
        assert.equal(state.file.path, 'src/a.ts');
        assert.equal(state.change.kind, 'write');
        assert.deepEqual(state.change.addedLines, [
          'export const a = 1;',
          'export const b = 2;',
        ]);
        assert.equal(env.globalState.calls, 1);
        assert.equal(env.globalState.lastModel, 'jev-sample');
        assert.equal(env.globalState.transientFailures, 0);
        assert.equal(env.reportCount, 2);

        assert.equal(env.bus.hasPendingJevNotes('ses_1'), true);
        const batch = env.bus.pullJevNotes('ses_1');
        assert.ok(batch !== undefined);
        assert.match(batch.text, /Sideroom Jev review \(model jev-sample, advisory, never a gate\):/);
        const failFastIndex = batch.text.indexOf('`src/a.ts` [fail-fast] p=0.95');
        const commandQueryIndex = batch.text.indexOf('`src/a.ts` [command-query] p=0.90');
        assert.ok(failFastIndex >= 0);
        assert.ok(commandQueryIndex > failFastIndex);
        assert.doesNotMatch(batch.text, /guard-clauses/);
        batch.confirmDelivered();
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        assert.equal(env.bus.pullJevNotes('ses_1'), undefined);
        assert.equal(
          env.globalState.metrics.snapshot().rules['fail-fast']?.emitted,
          1,
        );
        assert.equal(
          env.globalState.metrics.snapshot().rules['command-query']?.emitted,
          1,
        );
        assert.equal(
          env.globalState.metrics.snapshot().rules['guard-clauses'],
          undefined,
        );

        assert.equal(env.bus.hasJevReviewedFiles('ses_1', ['src/a.ts'], env.root), true);
        assert.equal(
          env.bus.hasJevReviewedFiles(
            'ses_1',
            ['src/a.ts', 'README.md', '.hidden/secret.ts', '../outside/file.ts'],
            env.root,
          ),
          true,
        );
        assert.equal(env.bus.hasJevReviewedFiles('ses_1', ['src/other.ts'], env.root), false);
        assert.equal(env.bus.hasJevReviewedFiles('ses_1', [], env.root), false);
        assert.equal(env.bus.hasJevReviewedFiles('ses_1', ['README.md'], env.root), false);
        assert.equal(env.bus.hasJevReviewedFiles('nope', ['src/a.ts'], env.root), false);

        const secondContent =
          'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n';
        await completeWrite(env, {
          path: 'src/a.ts',
          content: secondContent,
          id: 'write_2',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 2);
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), true);
        const remaining = env.bus.pullJevNotes('ses_1');
        assert.ok(remaining !== undefined);
        assert.match(remaining.text, /\[guard-clauses\] p=0\.85/);
        assert.doesNotMatch(remaining.text, /fail-fast|command-query/);
        remaining.confirmDelivered();
        assert.equal(
          env.globalState.metrics.snapshot().rules['guard-clauses']?.emitted,
          1,
        );

        await completeWrite(env, {
          path: 'src/a.ts',
          content:
            'export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\n',
          id: 'write_3',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 3);
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        assert.equal(env.globalState.calls, 3);
      },
    );
  });

  it('handles muted rules, note limits, dependencies, empty findings, and missing models', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { maxNotes: 1, calibrate: false },
        handler: responseWith((payload): Record<string, number> => {
          const state = payload.state as {
            readonly file?: { readonly path?: string };
          };
          if (state.file?.path === 'src/a.ts') {
            return { 'guard-clauses': 0.9 };
          }
          if (state.file?.path === 'src/empty.ts') {
            return {};
          }
          return {};
        }, { model: 'jev-deps' }),
      },
      async (env) => {
        writeFileSync(join(env.root, 'src', 'b.ts'), 'export const b = 1;\n');
        await completeWrite(env, {
          path: 'src/a.ts',
          content: "import './b';\nexport const a = 1;\n",
          id: 'a_1',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), true);
        assert.equal(
          env.bus.hasJevReviewedFiles('ses_1', ['src/a.ts'], env.root),
          true,
        );
        assert.equal(
          env.bus.hasJevReviewedFiles('ses_1', ['src/b.ts'], env.root),
          false,
        );
        assert.equal(
          env.bus.hasJevReviewedFiles(
            'ses_1',
            ['src/a.ts', 'src/b.ts'],
            env.root,
          ),
          false,
        );

        await completeWrite(env, {
          path: 'src/b.ts',
          content: 'export const b = 2;\n',
          id: 'b_1',
        });
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);

        await completeWrite(env, {
          path: 'src/a.ts',
          content:
            "import './b';\nexport const a = 1;\nexport const a2 = 2;\n",
          id: 'a_2',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), true);
        for (let index = 0; index < 10; index += 1) {
          env.globalState.metrics.delivered([note('src/other.ts', 'guard-clauses')], 1);
        }
        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, calibrate: true, maxNotes: 1 },
        };
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, calibrate: false, maxNotes: 0 },
        };
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, calibrate: false, maxNotes: 1 },
        };
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), true);
        const batch = env.bus.pullJevNotes('ses_1');
        assert.ok(batch !== undefined);
        assert.match(batch.text, /guard-clauses/);
        assert.match(batch.text, /model jev-deps/);
        batch.confirmDelivered();
        assert.equal(
          env.globalState.metrics.snapshot().rules['guard-clauses']?.emitted,
          11,
        );

        await completeWrite(env, {
          path: 'src/empty.ts',
          content: 'export const empty = 1;\n',
          id: 'empty_1',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.bus.hasPendingJevNotes('ses_1'), false);
        assert.equal(
          env.bus.hasJevReviewedFiles('ses_1', ['src/empty.ts'], env.root),
          true,
        );
        assert.equal(env.globalState.lastModel, 'jev-deps');
      },
    );

    await withGuard(
      {
        apiKey: 'ts_key',
        handler: responseWith({ 'guard-clauses': 0.95 }, { omitModel: true }),
      },
      async (env) => {
        await completeWrite(env, {
          path: 'src/no-model.ts',
          content: 'export const noModel = 1;\n',
          id: 'no_model',
        });
        await env.bus.waitForSettle('ses_1');
        const batch = env.bus.pullJevNotes('ses_1');
        assert.ok(batch !== undefined);
        assert.match(batch.text, /Sideroom Jev review \(advisory, never a gate\):/);
        assert.equal(env.globalState.lastModel, undefined);
        batch.confirmDelivered();
      },
    );
  });

  it('handles edit, patch, empty, missing-file, and failed tool operations', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        handler: responseWith({}),
      },
      async (env) => {
        const editPath = join(env.root, 'src', 'edit.ts');
        writeFileSync(editPath, 'const a = 1;\n');
        await beforeTool(env, {
          tool: 'edit',
          id: 'edit_1',
          input: {
            path: 'src/edit.ts',
            oldString: 'const a = 1;',
            newString: 'const a = 1;\nconst b = 2;',
          },
        });
        writeFileSync(editPath, 'const a = 1;\nconst b = 2;\n');
        await afterTool(env, {
          tool: 'edit',
          id: 'edit_1',
          input: { path: 'src/edit.ts' },
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        assert.deepEqual(
          (payloadFor(env.requests[0]!).state as {
            readonly change: { readonly addedLines: readonly string[] };
          }).change.addedLines,
          ['const b = 2;'],
        );

        const ghostPatch = [
          '*** Begin Patch',
          '*** Update File: src/ghost.ts',
          '@@',
          '+export const ghost = 1;',
          '*** End Patch',
        ].join('\n');
        await beforeTool(env, {
          tool: 'patch',
          id: 'patch_ghost',
          input: { patchText: ghostPatch },
        });
        writeFileSync(join(env.root, 'src', 'ghost.ts'), 'export const ghost = 1;\n');
        await afterTool(env, {
          tool: 'patch',
          id: 'patch_ghost',
          input: { patchText: ghostPatch },
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 2);
        assert.equal(
          (payloadFor(env.requests[1]!).state as {
            readonly file: { readonly path: string };
          }).file.path,
          'src/ghost.ts',
        );

        const patchPath = join(env.root, 'src', 'patch.ts');
        writeFileSync(patchPath, 'const a = 1;\n');
        const successPatch = [
          '*** Begin Patch',
          '*** Update File: src/patch.ts',
          '@@',
          ' const a = 1;',
          '+const b = 2;',
          '*** End Patch',
        ].join('\n');
        await beforeTool(env, {
          tool: 'patch',
          id: 'patch_ok',
          input: { patchText: successPatch },
        });
        writeFileSync(patchPath, 'const a = 1;\nconst b = 2;\n');
        await afterTool(env, {
          tool: 'patch',
          id: 'patch_ok',
          input: { patchText: successPatch },
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 3);
        assert.deepEqual(
          (payloadFor(env.requests[2]!).state as {
            readonly change: { readonly addedLines: readonly string[] };
          }).change.addedLines,
          ['const b = 2;'],
        );

        const failedHunkPath = join(env.root, 'src', 'failed-hunk.ts');
        writeFileSync(failedHunkPath, 'const changed = 1;\n');
        const failedPatch = [
          '*** Begin Patch',
          '*** Update File: src/failed-hunk.ts',
          '@@',
          '-missing',
          '+const changed = 1;',
          '*** End Patch',
        ].join('\n');
        await beforeTool(env, {
          tool: 'patch',
          id: 'patch_failed',
          input: { patchText: failedPatch },
        });
        await afterTool(env, {
          tool: 'patch',
          id: 'patch_failed',
          input: { patchText: failedPatch },
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 4);
        assert.deepEqual(
          (payloadFor(env.requests[3]!).state as {
            readonly change: { readonly addedLines: readonly string[] };
          }).change.addedLines,
          ['const changed = 1;'],
        );

        const failedBefore = env.requests.length;
        await beforeTool(env, {
          id: 'failed_status',
          input: { path: 'src/status.ts', content: 'export const status = 1;\n' },
        });
        writeFileSync(join(env.root, 'src', 'status.ts'), 'export const status = 1;\n');
        await afterTool(env, {
          id: 'failed_status',
          status: 'error',
          input: { path: 'src/status.ts' },
        });
        await beforeTool(env, {
          id: 'empty_lines',
          input: { path: 'src/empty-lines.ts', content: '\n\n' },
        });
        writeFileSync(join(env.root, 'src', 'empty-lines.ts'), '\n\n');
        await afterTool(env, {
          id: 'empty_lines',
          input: { path: 'src/empty-lines.ts' },
        });
        await beforeTool(env, {
          id: 'missing_after',
          input: { path: 'src/missing-after.ts', content: 'export const missing = 1;\n' },
        });
        await afterTool(env, {
          id: 'missing_after',
          input: { path: 'src/missing-after.ts' },
        });
        await beforeTool(env, {
          tool: 'patch',
          id: 'delete_only',
          input: {
            patchText:
              '*** Begin Patch\n*** Delete File: src/deleted.ts\n*** End Patch',
          },
        });
        await afterTool(env, {
          tool: 'patch',
          id: 'delete_only',
          input: {
            patchText:
              '*** Begin Patch\n*** Delete File: src/deleted.ts\n*** End Patch',
          },
        });
        await beforeTool(env, {
          id: 'hidden_file',
          input: { path: '.hidden/secret.ts', content: 'export const secret = 1;\n' },
        });
        await afterTool(env, {
          id: 'hidden_file',
          input: { path: '.hidden/secret.ts' },
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, failedBefore);
      },
    );
  });
});

describe('jev guard failures and control', () => {
  it('counts transient failures, stops calling, resets on success, and handles rate limits', async () => {
    let shouldThrow = true;
    await withGuard(
      {
        apiKey: 'ts_key',
        handler: responseWith((_payload) => {
          if (shouldThrow) {
            throw new Error('network down');
          }
          return { 'guard-clauses': 0.95 };
        }, { model: 'jev-ok' }),
      },
      async (env) => {
        for (let index = 0; index < 3; index += 1) {
          await completeWrite(env, {
            path: `src/fail${String(index)}.ts`,
            content: `export const fail${String(index)} = 1;\n`,
            id: `fail_${String(index)}`,
          });
          await env.bus.waitForSettle('ses_1');
        }
        assert.equal(env.requests.length, 3);
        assert.equal(env.globalState.transientFailures, 3);
        assert.equal(env.globalState.halted, JEV_STATUS.unavailable);
        assert.equal(guardStatus(env.globalState), JEV_STATUS.unavailable);
        assert.equal(shouldCallJev(env.globalState), false);
        assert.equal(env.reportCount, 6);

        await completeWrite(env, {
          path: 'src/after-limit.ts',
          content: 'export const after = 1;\n',
          id: 'after_limit',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 3);

        resetJevGlobal(env.globalState);
        shouldThrow = false;
        await completeWrite(env, {
          path: 'src/recovered.ts',
          content: 'export const recovered = 1;\n',
          id: 'recovered',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 4);
        assert.equal(env.globalState.transientFailures, 0);
        assert.equal(env.globalState.lastModel, 'jev-ok');
        assert.equal(env.globalState.calls, 4);
        env.bus.pullJevNotes('ses_1')?.confirmDelivered();
      },
    );

    let rateLimited = true;
    let running = false;
    await withGuard(
      {
        apiKey: 'ts_key',
        isSessionRunning: () => running,
        handler: (request, payload) =>
          rateLimited
            ? { status: 429, text: '' }
            : responseWith({}, { model: 'jev-after-limit' })(request, payload),
      },
      async (env) => {
        await completeWrite(env, {
          path: 'src/limited.ts',
          content: 'export const limited = 1;\n',
          id: 'limited_1',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        assert.equal(env.globalState.rateLimitedThisTurn, true);
        assert.equal(guardStatus(env.globalState), JEV_STATUS.rateLimited);

        await completeWrite(env, {
          path: 'src/limited2.ts',
          content: 'export const limited2 = 1;\n',
          id: 'limited_2',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        assert.equal(env.globalState.calls, 1);

        running = true;
        await prompt(env);
        assert.equal(env.globalState.rateLimitedThisTurn, true);
        assert.equal(env.globalState.calls, 1);

        running = false;
        rateLimited = false;
        await prompt(env);
        assert.equal(env.globalState.rateLimitedThisTurn, false);
        assert.equal(env.globalState.calls, 0);

        await completeWrite(env, {
          path: 'src/limited3.ts',
          content: 'export const limited3 = 1;\n',
          id: 'limited_3',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 2);
        assert.equal(env.globalState.lastModel, 'jev-after-limit');
      },
    );
  });

  it('halts on quota and auth failures and recovers auth after a key change', async () => {
    let mode: 'quota' | 'auth' | 'ok' = 'quota';
    await withGuard(
      {
        apiKey: 'ts_first',
        handler: (request, payload) => {
          if (mode === 'quota') {
            return { status: 402, text: '' };
          }
          if (mode === 'auth') {
            return { status: 401, text: '' };
          }
          return responseWith({}, { model: 'jev-recovered' })(request, payload);
        },
      },
      async (env) => {
        await completeWrite(env, {
          path: 'src/quota.ts',
          content: 'export const quota = 1;\n',
          id: 'quota',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.globalState.halted, JEV_STATUS.quota);
        assert.equal(guardStatus(env.globalState), JEV_STATUS.quota);
        assert.equal(shouldCallJev(env.globalState), false);

        env.apiKey.value = 'ts_second';
        await beforeTool(env, { tool: 'read', id: 'read_1', input: {} });
        assert.equal(env.globalState.halted, JEV_STATUS.quota);

        resetJevGlobal(env.globalState);
        mode = 'auth';
        env.apiKey.value = 'ts_auth';
        await completeWrite(env, {
          path: 'src/auth.ts',
          content: 'export const auth = 1;\n',
          id: 'auth',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.globalState.halted, JEV_STATUS.auth);

        mode = 'ok';
        env.apiKey.value = 'ts_third';
        await beforeTool(env, { tool: 'read', id: 'read_2', input: {} });
        assert.equal(env.globalState.halted, undefined);
        assert.equal(env.globalState.transientFailures, 0);
        assert.equal(shouldCallJev(env.globalState), true);

        await completeWrite(env, {
          path: 'src/recovered-auth.ts',
          content: 'export const recoveredAuth = 1;\n',
          id: 'recovered_auth',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.at(-1)?.apiKey, 'ts_third');
        assert.equal(env.globalState.lastModel, 'jev-recovered');
      },
    );
  });

  it('cancels queued reviews on session events, cancelAll, aborts, and key changes', async () => {
    const fakeEvents = createFakeEvents();
    await withGuard(
      {
        apiKey: 'ts_key',
        sessionEvents: fakeEvents.events,
      },
      async (env) => {
        assert.equal(env.bus.hasPendingJevNotes('missing'), false);
        assert.equal(env.bus.pullJevNotes('missing'), undefined);
        assert.equal(env.bus.hasJevReviewedFiles('missing', ['src/a.ts'], env.root), false);
        await env.bus.waitForSettle('missing');

        let release: ((response: JevHttpResponse) => void) | undefined;
        const handlerEnv = await createGuard({
          apiKey: 'ts_key',
          sessionEvents: fakeEvents.events,
          handler: () => new Promise<JevHttpResponse>((resolve) => {
            release = resolve;
          }),
        });
        try {
          writeFileSync(join(handlerEnv.root, 'src', 'a.ts'), 'export const a = 1;\n');
          await beforeTool(handlerEnv, {
            id: 'event_write',
            input: { path: 'src/a.ts', content: 'export const a = 2;\n' },
          });
          await afterTool(handlerEnv, {
            id: 'event_write',
            input: { path: 'src/a.ts' },
          });
          await tick();
          assert.equal(handlerEnv.globalState.calls, 1);
          const signal = handlerEnv.requests[0]?.signal;
          assert.ok(signal !== undefined);
          await fakeEvents.emit('session.execution.interrupted', undefined);
          await fakeEvents.emit('session.execution.interrupted', 'unknown');
          assert.equal(signal.aborted, false);
          await fakeEvents.emit('session.execution.interrupted', 'ses_1');
          assert.equal(signal.aborted, true);
          release?.({ status: 200, text: JSON.stringify({ answers: {} }) });
          await handlerEnv.bus.waitForSettle('ses_1');
          assert.equal(handlerEnv.bus.hasPendingJevNotes('ses_1'), false);
          assert.equal(
            handlerEnv.bus.hasJevReviewedFiles('ses_1', ['src/a.ts'], handlerEnv.root),
            false,
          );
          assert.equal(handlerEnv.reportCount, 1);

          let failedRelease: ((response: JevHttpResponse) => void) | undefined;
          const failedEnv = await createGuard({
            apiKey: 'ts_key',
            sessionEvents: fakeEvents.events,
            handler: () => new Promise<JevHttpResponse>((resolve) => {
              failedRelease = resolve;
            }),
          });
          try {
            writeFileSync(join(failedEnv.root, 'src', 'b.ts'), 'export const b = 1;\n');
            await beforeTool(failedEnv, {
              id: 'failed_event_write',
              input: { path: 'src/b.ts', content: 'export const b = 2;\n' },
            });
            await afterTool(failedEnv, {
              id: 'failed_event_write',
              input: { path: 'src/b.ts' },
            });
            await tick();
            await fakeEvents.emit('session.execution.failed', 'ses_1');
            assert.equal(failedEnv.requests[0]?.signal?.aborted, true);
            failedRelease?.({
              status: 200,
              text: JSON.stringify({ answers: {} }),
            });
            await failedEnv.bus.waitForSettle('ses_1');
            assert.equal(failedEnv.bus.hasPendingJevNotes('ses_1'), false);
            assert.equal(failedEnv.globalState.calls, 1);
          } finally {
            cleanup(failedEnv);
          }
        } finally {
          cleanup(handlerEnv);
        }

        let cancelRelease: ((response: JevHttpResponse) => void) | undefined;
        const cancelEnv = await createGuard({
          apiKey: 'ts_key',
          handler: () => new Promise<JevHttpResponse>((resolve) => {
            cancelRelease = resolve;
          }),
        });
        try {
          writeFileSync(join(cancelEnv.root, 'src', 'c.ts'), 'export const c = 1;\n');
          await beforeTool(cancelEnv, {
            id: 'cancel_all',
            input: { path: 'src/c.ts', content: 'export const c = 2;\n' },
          });
          await afterTool(cancelEnv, {
            id: 'cancel_all',
            input: { path: 'src/c.ts' },
          });
          await tick();
          cancelEnv.controller.cancelAll();
          assert.equal(cancelEnv.requests[0]?.signal?.aborted, true);
          cancelRelease?.({
            status: 200,
            text: JSON.stringify({ answers: {} }),
          });
          await cancelEnv.bus.waitForSettle('ses_1');
          assert.equal(cancelEnv.bus.hasPendingJevNotes('ses_1'), false);
        } finally {
          cleanup(cancelEnv);
        }

        let keyRelease: ((response: JevHttpResponse) => void) | undefined;
        const keyEnv = await createGuard({
          apiKey: 'ts_key',
          handler: () => new Promise<JevHttpResponse>((resolve) => {
            keyRelease = resolve;
          }),
        });
        try {
          writeFileSync(join(keyEnv.root, 'src', 'd.ts'), 'export const d = 1;\n');
          await beforeTool(keyEnv, {
            id: 'key_change',
            input: { path: 'src/d.ts', content: 'export const d = 2;\n' },
          });
          await afterTool(keyEnv, {
            id: 'key_change',
            input: { path: 'src/d.ts' },
          });
          await tick();
          keyEnv.apiKey.value = 'ts_other';
          keyRelease?.({
            status: 200,
            text: JSON.stringify({ model: 'jev-model', answers: {} }),
          });
          await keyEnv.bus.waitForSettle('ses_1');
          assert.equal(keyEnv.bus.hasPendingJevNotes('ses_1'), false);
          assert.equal(
            keyEnv.bus.hasJevReviewedFiles('ses_1', ['src/d.ts'], keyEnv.root),
            false,
          );
          assert.equal(keyEnv.globalState.lastModel, undefined);
        } finally {
          cleanup(keyEnv);
        }

        let cancelledRelease: ((response: JevHttpResponse) => void) | undefined;
        const cancelledEnv = await createGuard({
          apiKey: 'ts_key',
          sessionEvents: fakeEvents.events,
          handler: () => new Promise<JevHttpResponse>((_resolve, reject) => {
            cancelledRelease = () => {
              reject(new Error('aborted transport'));
            };
          }),
        });
        try {
          writeFileSync(join(cancelledEnv.root, 'src', 'e.ts'), 'export const e = 1;\n');
          await beforeTool(cancelledEnv, {
            id: 'cancelled_transport',
            input: { path: 'src/e.ts', content: 'export const e = 2;\n' },
          });
          await afterTool(cancelledEnv, {
            id: 'cancelled_transport',
            input: { path: 'src/e.ts' },
          });
          await tick();
          await fakeEvents.emit('session.execution.interrupted', 'ses_1');
          cancelledRelease?.({
            status: 200,
            text: JSON.stringify({ answers: {} }),
          });
          await cancelledEnv.bus.waitForSettle('ses_1');
          assert.equal(cancelledEnv.globalState.transientFailures, 0);
          assert.equal(cancelledEnv.globalState.halted, undefined);
          assert.equal(cancelledEnv.globalState.rateLimitedThisTurn, false);
          assert.equal(cancelledEnv.reportCount, 1);
        } finally {
          cleanup(cancelledEnv);
        }
      },
    );
  });
  it('uses default settings when no loader is supplied', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        useDefaultSettings: true,
        handler: responseWith({}, { model: 'jev-default' }),
      },
      async (env) => {
        await completeWrite(env, {
          path: 'src/default-settings.ts',
          content: 'export const defaultSettings = 1;\n',
          id: 'default_settings',
        });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        assert.equal(
          payloadFor(env.requests[0]!).model,
          env.settings.value.jev.model,
        );
        assert.equal(env.reportCount, 2);
      },
    );
  });

  it('cancels active and queued reviews on the next prompt', async () => {
    let release: ((response: JevHttpResponse) => void) | undefined;
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { concurrency: 1 },
        handler: () => new Promise<JevHttpResponse>((resolve) => {
          release = resolve;
        }),
      },
      async (env) => {
        writeFileSync(join(env.root, 'src', 'active.ts'), 'export const a = 1;\n');
        await beforeTool(env, {
          id: 'prompt_active',
          input: { path: 'src/active.ts', content: 'export const a = 2;\n' },
        });
        await afterTool(env, {
          id: 'prompt_active',
          input: { path: 'src/active.ts' },
        });
        await tick();
        assert.equal(env.requests.length, 1);

        writeFileSync(join(env.root, 'src', 'queued.ts'), 'export const q = 1;\n');
        await beforeTool(env, {
          id: 'prompt_queued',
          input: { path: 'src/queued.ts', content: 'export const q = 2;\n' },
        });
        await afterTool(env, {
          id: 'prompt_queued',
          input: { path: 'src/queued.ts' },
        });

        await prompt(env);
        assert.equal(env.requests[0]?.signal?.aborted, true);
        assert.equal(env.globalState.calls, 0);
        release?.({ status: 200, text: JSON.stringify({ answers: {} }) });
        await env.bus.waitForSettle('ses_1');
        assert.equal(env.requests.length, 1);
        assert.equal(env.reportCount, 1);
      },
    );
  });
});

describe('jev guard ask, todo, and plan reviews', () => {
  const askInput = {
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
  };
  const askResult = {
    content: 'ok',
    metadata: { cancelled: false, questions: [], answers: [] },
  };

  it('reviews questionnaires once per finding and skips disabled or invalid requests', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { reviewQuestions: true },
        handler: responseWith(
          {
            'question-options': 0.95,
            'question-recommendation': 0.85,
          },
          { model: 'jev-ask' },
        ),
      },
      async (env) => {
        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_1',
          input: askInput,
          result: askResult,
        });
        await env.bus.waitForSettle('ses_ask');
        assert.equal(env.requests.length, 1);
        const payload = payloadFor(env.requests[0]!);
        assert.ok(GATE_RULE_ID in payload.questions);
        assert.ok('question-options' in payload.questions);
        assert.ok('question-recommendation' in payload.questions);
        assert.equal(env.bus.hasPendingReviewNotes('ses_ask'), true);
        const notes = env.bus.pullReviewNotes('ses_ask');
        assert.equal(notes.length, 1);
        assert.match(notes[0] ?? '', /Sideroom Jev review \(model jev-ask/);
        assert.match(notes[0] ?? '', /`sideroom_ask` \[question-options\] p=0\.95/);
        assert.match(notes[0] ?? '', /`sideroom_ask` \[question-recommendation\] p=0\.85/);

        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_2',
          input: askInput,
          result: askResult,
        });
        await env.bus.waitForSettle('ses_ask');
        assert.equal(env.requests.length, 2);
        assert.equal(env.bus.hasPendingReviewNotes('ses_ask'), false);

        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, reviewQuestions: false },
        };
        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_disabled',
          input: askInput,
          result: askResult,
        });
        await env.bus.waitForSettle('ses_ask');
        assert.equal(env.requests.length, 2);

        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, reviewQuestions: true },
        };
        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_no_meta',
          input: askInput,
          result: { content: 'ok' },
        });
        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_cancelled',
          input: askInput,
          result: {
            content: 'ok',
            metadata: { cancelled: true },
          },
        });
        await afterTool(env, {
          tool: 'sideroom_ask',
          sessionID: 'ses_ask',
          id: 'ask_invalid',
          input: { questions: [] },
          result: {
            content: 'ok',
            metadata: { cancelled: false },
          },
        });
        await env.bus.waitForSettle('ses_ask');
        assert.equal(env.requests.length, 2);
      },
    );
  });

  const completedTodo = {
    action: 'update' as const,
    items: [
      {
        id: 'task1',
        content: 'Ship it',
        status: 'completed' as const,
      },
    ],
  };

  it('reviews completed board items with evidence, respects workflow flag, and deduplicates', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { reviewWorkflows: true },
        handler: responseWith(
          (payload): Record<string, number> =>
            'board-completion' in payload.questions
              ? { 'board-completion': 0.95 }
              : {},
          { model: 'jev-board' },
        ),
      },
      async (env) => {
        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_no_metadata',
          input: { action: 'update', patches: [{ id: 'task1', status: 'completed' }] },
          result: { content: 'ok' },
        });
        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_bad_metadata',
          input: { action: 'update', patches: [{ id: 'task1', status: 'completed' }] },
          result: { content: 'ok', metadata: { error: true } },
        });
        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_no_evidence',
          input: { action: 'update', patches: [{ id: 'task1', status: 'completed' }] },
          result: { content: 'ok', metadata: completedTodo },
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 0);

        await completeWrite(env, {
          path: 'src/done.ts',
          content: 'export const done = 1;\n',
          id: 'done_write',
          sessionID: 'ses_board',
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 1);

        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_1',
          sessionID: 'ses_board',
          input: { action: 'update', patches: [{ id: 'task1', status: 'completed' }] },
          result: { content: 'ok', metadata: completedTodo },
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 2);
        const todoPayload = payloadFor(env.requests[1]!);
        assert.ok('board-completion' in todoPayload.questions);
        assert.equal(
          (todoPayload.state as { readonly kind: string }).kind,
          'completion',
        );
        assert.equal(env.bus.hasPendingJevNotes('ses_board'), true);
        const batch = env.bus.pullJevNotes('ses_board');
        assert.ok(batch !== undefined);
        assert.match(batch.text, /`sideroom_todo` \[board-completion\] p=0\.95/);
        assert.match(batch.text, /model jev-board/);
        batch.confirmDelivered();
        assert.equal(
          env.globalState.metrics.snapshot().rules['board-completion'],
          undefined,
        );

        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_2',
          sessionID: 'ses_board',
          input: { action: 'update', patches: [{ id: 'task1', status: 'completed' }] },
          result: { content: 'ok', metadata: completedTodo },
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 2);

        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_propose',
          sessionID: 'ses_board',
          input: {
            action: 'propose',
            items: [
              { id: 'task2', content: 'Next task', status: 'completed' },
              { id: 'task3', content: 'Pending', status: 'in_progress' },
            ],
          },
          result: {
            content: 'ok',
            metadata: {
              action: 'propose',
              items: [
                { id: 'task2', content: 'Next task', status: 'completed' },
                { id: 'task3', content: 'Pending', status: 'in_progress' },
              ],
            },
          },
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 3);
        assert.equal(
          (payloadFor(env.requests[2]!).state as {
            readonly items: readonly { readonly id: string }[];
          }).items[0]?.id,
          'task2',
        );
        env.bus.pullJevNotes('ses_board')?.confirmDelivered();

        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, reviewWorkflows: false },
        };
        await afterTool(env, {
          tool: 'sideroom_todo',
          id: 'todo_disabled',
          sessionID: 'ses_board',
          input: { action: 'update', patches: [{ id: 'task2', status: 'completed' }] },
          result: { content: 'ok', metadata: completedTodo },
        });
        await env.bus.waitForSettle('ses_board');
        assert.equal(env.requests.length, 3);
      },
    );
  });

  it('reviews plan replies once per text and skips disabled, missing, or oversized plans', async () => {
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { reviewPlans: true },
        handler: responseWith((payload): Record<string, number> => {
          const state = payload.state as {
            readonly plan?: { readonly text?: string };
          };
          const plan = state.plan?.text ?? '';
          if (plan.includes('verify')) {
            return { 'plan-verification': 0.95 };
          }
          return {};
        }, { model: 'jev-plan' }),
      },
      async (env) => {
        writeFileSync(join(env.root, 'src', 'design.ts'), 'export const design = 1;\n');
        writeFileSync(join(env.root, 'src', 'huge.ts'), `export const huge = '${'x'.repeat(40_000)}';\n`);
        env.host.setSessionContext('ses_plan', []);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 0);
        assert.equal(env.host.syntheticCalls.length, 0);

        env.host.setSessionContext('ses_plan', [
          {
            type: 'assistant',
            agent: 'build',
            content: [{ type: 'text', text: 'Plan: update src/design.ts' }],
          },
        ]);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 0);

        env.host.setSessionContext('ses_plan', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [
              {
                type: 'text',
                text: 'Plan: update src/design.ts, src/missing.ts, src/.hidden/secret.ts, ../outside.ts and verify with tests.',
              },
            ],
          },
        ]);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 1);
        const payload = payloadFor(env.requests[0]!);
        const state = payload.state as {
          readonly files: readonly { readonly path: string }[];
          readonly plan: { readonly text: string };
        };
        assert.deepEqual(state.files.map((file) => file.path), ['src/design.ts']);
        assert.ok('plan-verification' in payload.questions);
        assert.ok('plan-duplicates-existing' in payload.questions);
        assert.equal(env.host.syntheticCalls.length, 1);
        assert.match(
          env.host.syntheticCalls[0]?.text ?? '',
          /Sideroom Jev plan review \(model jev-plan, advisory, never a gate\):/,
        );
        assert.match(
          env.host.syntheticCalls[0]?.text ?? '',
          /- \[plan-verification\] p=0\.95/,
        );

        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 1);
        assert.equal(env.host.syntheticCalls.length, 1);

        env.host.setSessionContext('ses_plan', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [
              {
                type: 'text',
                text: 'Plan: update src/huge.ts and verify it.',
              },
            ],
          },
        ]);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 2);
        const droppedPayload = payloadFor(env.requests[1]!);
        assert.deepEqual(
          (droppedPayload.state as { readonly files: readonly unknown[] }).files,
          [],
        );
        assert.equal('plan-duplicates-existing' in droppedPayload.questions, false);
        assert.equal('plan-verification' in droppedPayload.questions, true);
        env.host.syntheticCalls.length = 0;

        env.host.setSessionContext('ses_plan', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [{ type: 'text', text: 'Plan: '.repeat(10_000) }],
          },
        ]);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 2);
        assert.equal(env.host.syntheticCalls.length, 0);

        env.host.setSessionContext('ses_plan', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [{ type: 'text', text: 'Plan: update src/design.ts, no findings.' }],
          },
        ]);
        await env.host.runIdle('ses_plan');
        assert.equal(env.requests.length, 3);
        assert.equal(env.host.syntheticCalls.length, 0);
      },
    );

    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { reviewPlans: false },
        handler: responseWith({ 'plan-verification': 0.95 }),
      },
      async (env) => {
        env.host.setSessionContext('ses_disabled', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [{ type: 'text', text: 'Plan: update src/design.ts and verify.' }],
          },
        ]);
        await env.host.runIdle('ses_disabled');
        assert.equal(env.requests.length, 0);
        assert.equal(env.host.syntheticCalls.length, 0);
      },
    );

    await withGuard(
      {
        apiKey: 'ts_key',
        handler: responseWith(
          {
            'plan-verification': 0.95,
            'plan-bundled-decisions': 0.9,
          },
          { omitModel: true },
        ),
      },
      async (env) => {
        env.host.setSessionContext('ses_no_model', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [{ type: 'text', text: 'Plan: verify everything.' }],
          },
        ]);
        env.globalState.halted = JEV_STATUS.quota;
        await env.host.runIdle('ses_no_model');
        assert.equal(env.requests.length, 0);
        resetJevGlobal(env.globalState);
        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, reviewPlans: true },
        };
        await env.host.runIdle('ses_no_model');
        assert.equal(env.requests.length, 1);
        assert.match(
          env.host.syntheticCalls[0]?.text ?? '',
          /Sideroom Jev plan review \(advisory, never a gate\):/,
        );
        env.settings.value = {
          ...env.settings.value,
          jev: { ...env.settings.value.jev, reviewPlans: true },
        };
        env.host.setSessionContext('ses_no_key', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [{ type: 'text', text: 'Plan: verify without key.' }],
          },
        ]);
        env.apiKey.value = undefined;
        await env.host.runIdle('ses_no_key');
        assert.equal(env.requests.length, 1);
      },
    );
  });

  it('sorts tied notes deterministically, keeps subagent calls, handles revert, background jobs, and maxRelatedFiles', async () => {
    const fakeEvents = createFakeEvents();
    await withGuard(
      {
        apiKey: 'ts_key',
        settings: { maxNotes: 4, maxRelatedFiles: 1, reviewPlans: true },
        sessionEvents: fakeEvents.events,
        isSubagent: async (sessionID) => sessionID === 'ses_child',
        handler: responseWith((payload): Record<string, number> => {
          const state = payload.state as {
            readonly file?: { readonly path?: string };
            readonly plan?: { readonly text?: string };
          };
          if (state.plan !== undefined) {
            return { 'plan-verification': 0.95 };
          }
          if (state.file?.path === 'src/z.ts') {
            return { 'guard-clauses': 0.9, 'fail-fast': 0.9 };
          }
          return { 'guard-clauses': 0.9 };
        }, { model: 'jev-sort' }),
      },
      async (env) => {
        await completeWrite(env, {
          path: 'src/z.ts',
          content: 'export const z = 1;\n',
          id: 'z_1',
          sessionID: 'ses_root',
        });
        await completeWrite(env, {
          path: 'src/a.ts',
          content: 'export const a = 1;\n',
          id: 'a_1',
          sessionID: 'ses_root',
        });
        await env.bus.waitForSettle('ses_root');
        assert.equal(env.globalState.calls, 2);

        const batch = env.bus.pullJevNotes('ses_root');
        assert.ok(batch !== undefined);
        const aIdx = batch.text.indexOf('`src/a.ts` [guard-clauses]');
        const zFailIdx = batch.text.indexOf('`src/z.ts` [fail-fast]');
        const zGuardIdx = batch.text.indexOf('`src/z.ts` [guard-clauses]');
        assert.ok(aIdx >= 0 && zFailIdx > aIdx && zGuardIdx > zFailIdx);

        await prompt(env, 'ses_child');
        assert.equal(env.globalState.calls, 2);

        await completeWrite(env, {
          path: 'src/revert-me.ts',
          content: 'export const r = 1;\n',
          id: 'r_1',
          sessionID: 'ses_root',
        });
        await env.bus.waitForSettle('ses_root');
        assert.equal(env.bus.hasPendingJevNotes('ses_root'), true);
        assert.equal(
          env.bus.hasJevReviewedFiles('ses_root', ['src/revert-me.ts'], env.root),
          true,
        );

        await fakeEvents.emit('session.revert.committed', undefined);
        await fakeEvents.emit('session.revert.committed', 'ses_unknown');
        await fakeEvents.emit('session.revert.committed', 'ses_root');
        assert.equal(env.bus.hasPendingJevNotes('ses_root'), false);
        assert.equal(
          env.bus.hasJevReviewedFiles('ses_root', ['src/revert-me.ts'], env.root),
          false,
        );

        writeFileSync(join(env.root, 'src', 'one.ts'), 'export const one = 1;\n');
        writeFileSync(join(env.root, 'src', 'two.ts'), 'export const two = 2;\n');
        env.host.setSessionContext('ses_bg_plan', [
          {
            type: 'assistant',
            agent: 'plan',
            content: [
              {
                type: 'text',
                text: 'Plan: update src/one.ts and src/two.ts.',
              },
            ],
          },
        ]);
        const beforePlanCalls = env.requests.length;
        await env.host.runIdle('ses_bg_plan', [
          {
            kind: 'shell',
            sessionID: 'ses_bg_plan' as never,
            shellID: 'sh_1',
            command: 'npm test',
          },
        ]);
        assert.equal(env.requests.length, beforePlanCalls);

        await env.host.runIdle('ses_bg_plan', [
          {
            kind: 'shell',
            sessionID: 'ses_other' as never,
            shellID: 'sh_2',
            command: 'npm test',
          },
        ]);
        assert.equal(env.requests.length, beforePlanCalls + 1);
        const planPayload = payloadFor(env.requests.at(-1)!);
        assert.deepEqual(
          (
            planPayload.state as {
              readonly files: readonly { readonly path: string }[];
            }
          ).files.map((file) => file.path),
          ['src/one.ts'],
        );

        await fakeEvents.emit('session.revert.staged', 'ses_bg_plan');
        await env.host.runIdle('ses_bg_plan');
        assert.equal(env.requests.length, beforePlanCalls + 2);

        await fakeEvents.emit('session.revert.cleared', 'ses_bg_plan');
        await env.host.runIdle('ses_bg_plan');
        assert.equal(env.requests.length, beforePlanCalls + 3);

        await fakeEvents.emit('session.deleted', undefined);
        await fakeEvents.emit('session.deleted', 'ses_unknown');
        await fakeEvents.emit('session.deleted', 'ses_bg_plan');
        await env.host.runIdle('ses_bg_plan');
        assert.equal(env.requests.length, beforePlanCalls + 4);

        env.controller.resetAll();
        assert.equal(env.bus.hasPendingJevNotes('ses_bg_plan'), false);
      },
    );
  });
});
