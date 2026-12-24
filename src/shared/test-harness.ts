import type { Plugin } from '@opencode/plugin';
import type { SessionHooks, SessionIdle, SessionStep } from '@opencode/plugin/promise/session';
import type { ToolHooks, Info as PromiseToolInfo, ToolContext } from '@opencode/plugin/promise/tool';
import type { Skill } from '@opencode/schema/skill';
import type { Tool } from '@opencode/schema/tool';
import type { Rpc } from '@opencode/schema/rpc';

type HookHandler<T> = (event: T) => Promise<void> | void;

export interface SyntheticCall {
  readonly sessionID: string;
  readonly text: string;
  readonly description?: string | null;
  readonly delivery?: 'steer' | 'queue' | null;
  readonly resume?: boolean | null;
}

export interface EmittedRpcEvent {
  readonly rpcId: string;
  readonly name: string;
  readonly data: unknown;
}

export interface FakeCommand {
  readonly name: string;
  readonly description?: string;
  readonly execute: (input: unknown) => Promise<void>;
}

export interface FakeOpenCodeHost {
  readonly ctx: Plugin.Context;
  readonly tools: Map<string, PromiseToolInfo>;
  readonly skills: Map<string, Skill.Info>;
  readonly storage: Map<string, unknown>;
  readonly syntheticCalls: SyntheticCall[];
  readonly rpcHandlers: Map<string, Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>>;
  readonly rpcEvents: EmittedRpcEvent[];
  readonly runSessionHook: <K extends keyof SessionHooks>(
    name: K,
    event: SessionHooks[K],
  ) => Promise<void>;
  readonly runToolBefore: (
    event: ToolHooks['execute.before'],
  ) => Promise<void>;
  readonly runToolAfter: (event: ToolHooks['execute.after']) => Promise<void>;
  readonly runStep: (sessionID: string, first?: boolean) => Promise<SessionStep>;
  readonly runIdle: (
    sessionID: string,
    background?: SessionIdle['background'],
  ) => Promise<void>;
  readonly invokeTool: (
    name: string,
    input: unknown,
    overrides?: Partial<ToolContext>,
  ) => Promise<Tool.Result>;
  readonly invokeRpc: (
    rpcId: string,
    method: string,
    input?: unknown,
  ) => Promise<unknown>;
  readonly commands: Map<string, FakeCommand>;
  readonly invokeCommand: (
    name: string,
    input: { readonly sessionID: string; readonly text: string },
  ) => Promise<void>;
  readonly emitHostEvent: (type: string, data?: unknown) => void;
  readonly flushEvents: () => Promise<void>;
  readonly setSessionParent: (sessionID: string, parentID: string) => void;
  readonly setSessionContext: (
    sessionID: string,
    messages: readonly unknown[],
  ) => void;
  readonly reloadSkills: () => Promise<void>;
  readonly reloadTools: () => Promise<void>;
}

export function createFakeOpenCodeHost(
  directory: string,
  options: Record<string, unknown> = {},
): FakeOpenCodeHost {
  const sessionHooks = new Map<string, HookHandler<unknown>[]>();
  const toolBeforeHooks: HookHandler<ToolHooks['execute.before']>[] = [];
  const toolAfterHooks: HookHandler<ToolHooks['execute.after']>[] = [];
  const toolTransforms: Array<(editor: unknown) => void> = [];
  const skillTransforms: Array<(editor: unknown) => void> = [];
  const tools = new Map<string, PromiseToolInfo>();
  const skills = new Map<string, Skill.Info>();
  const storage = new Map<string, unknown>();
  const syntheticCalls: SyntheticCall[] = [];
  const rpcHandlers = new Map<
    string,
    Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>
  >();
  const rpcEvents: EmittedRpcEvent[] = [];
  const commands = new Map<string, FakeCommand>();
  const sessionParents = new Map<string, string>();
  const sessionContexts = new Map<string, readonly unknown[]>();
  interface HostEventSubscription {
    readonly types: ReadonlySet<string> | undefined;
    readonly queue: Array<{ readonly type: string; readonly data: unknown }>;
    readonly waiters: Array<
      (
        result: IteratorResult<{ readonly type: string; readonly data: unknown }>,
      ) => void
    >;
    closed: boolean;
  }
  const hostSubscribers = new Set<HostEventSubscription>();
  const closeSubscription = (subscription: HostEventSubscription): void => {
    if (subscription.closed) {
      return;
    }
    subscription.closed = true;
    hostSubscribers.delete(subscription);
    for (const waiter of subscription.waiters.splice(0)) {
      waiter({ value: undefined, done: true });
    }
  };
  const makeHostSubscription = (options?: {
    readonly types?: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
  }) => {
    const subscription: HostEventSubscription = {
      types: options?.types === undefined ? undefined : new Set(options.types),
      queue: [],
      waiters: [],
      closed: false,
    };
    hostSubscribers.add(subscription);
    options?.signal?.addEventListener(
      'abort',
      () => {
        closeSubscription(subscription);
      },
      { once: true },
    );
    return {
      [Symbol.asyncIterator](): AsyncIterator<{
        readonly type: string;
        readonly data: unknown;
      }> {
        return {
          next() {
            const queued = subscription.queue.shift();
            if (queued !== undefined) {
              return Promise.resolve({ value: queued, done: false as const });
            }
            if (subscription.closed) {
              return Promise.resolve({ value: undefined, done: true as const });
            }
            return new Promise((resolve) => {
              subscription.waiters.push(resolve);
            });
          },
          return() {
            closeSubscription(subscription);
            return Promise.resolve({ value: undefined, done: true as const });
          },
        };
      },
    };
  };
  const emitHostEvent = (type: string, data?: unknown): void => {
    const event = { type, data: data ?? {} };
    for (const subscription of hostSubscribers) {
      if (subscription.closed) {
        continue;
      }
      if (
        subscription.types !== undefined
        && !subscription.types.has(type)
      ) {
        continue;
      }
      const waiter = subscription.waiters.shift();
      if (waiter !== undefined) {
        waiter({ value: event, done: false });
      } else {
        subscription.queue.push(event);
      }
    }
  };
  const flushEvents = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  };

  const makeToolEditor = () => ({
    list: () =>
      [...tools.entries()].map(([id, info]) => ({ ...info, id })),
    get: (id: string) => {
      const found = tools.get(id);
      return found === undefined ? undefined : { ...found, id };
    },
    namespace: () => {},
    add: (info: PromiseToolInfo) => {
      tools.set(info.name, info);
    },
    update: (id: string, updater: (tool: PromiseToolInfo) => void) => {
      const existing = tools.get(id);
      if (existing !== undefined) {
        const draft = { ...existing };
        updater(draft);
        tools.set(id, draft);
      }
    },
    remove: (id: string) => {
      tools.delete(id);
    },
  });

  const makeSkillEditor = () => ({
    list: () => [...skills.values()],
    get: (id: string) => skills.get(id),
    add: (skill: Skill.Info) => {
      skills.set(skill.id, skill);
    },
    update: (id: string, updater: (skill: Skill.Info) => void) => {
      const existing = skills.get(id);
      if (existing !== undefined) {
        const draft = { ...existing };
        updater(draft);
        skills.set(id, draft);
      }
    },
    remove: (id: string) => {
      skills.delete(id);
    },
  });

  const reloadTools = async () => {
    const editor = makeToolEditor();
    for (const transform of toolTransforms) {
      transform(editor);
    }
  };

  const reloadSkills = async () => {
    const editor = makeSkillEditor();
    for (const transform of skillTransforms) {
      transform(editor);
    }
  };

  const disposeNoop = async () => {};

  const ctx = {
    app: { name: 'cli', version: '2.6.7', channel: 'latest' },
    location: {
      directory,
      project: {
        id: 'proj_test',
        directory,
        canonical: directory,
      },
    },
    options,
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, structuredClone(value));
      },
      remove: async (key: string) => {
        storage.delete(key);
      },
      scan: async ({ prefix }: { prefix?: string } = {}) => {
        const entries = [...storage.entries()]
          .filter(([key]) => prefix === undefined || key.startsWith(prefix))
          .map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { entries };
      },
    },
    event: {
      subscribe: (options?: {
        readonly types?: ReadonlyArray<string>;
        readonly signal?: AbortSignal;
      }) => makeHostSubscription(options),
    },
    command: {
      transform: async (callback: (editor: unknown) => void) => {
        callback({
          add: (definition: FakeCommand) => {
            commands.set(definition.name, definition);
          },
        });
        return { dispose: disposeNoop };
      },
      list: async () => [...commands.values()],
    },
    skill: {
      list: async () => [...skills.values()],
      transform: async (callback: (editor: unknown) => void) => {
        skillTransforms.push(callback);
        callback(makeSkillEditor());
        return { dispose: disposeNoop };
      },
      reload: reloadSkills,
    },
    tool: {
      list: async () =>
        [...tools.entries()].map(([id, info]) => ({ ...info, id })),
      transform: async (callback: (editor: unknown) => void) => {
        toolTransforms.push(callback);
        callback(makeToolEditor());
        return { dispose: disposeNoop };
      },
      reload: reloadTools,
      hook: async (name: keyof ToolHooks, callback: HookHandler<unknown>) => {
        if (name === 'execute.before') {
          toolBeforeHooks.push(
            callback as HookHandler<ToolHooks['execute.before']>,
          );
        } else if (name === 'execute.after') {
          toolAfterHooks.push(
            callback as HookHandler<ToolHooks['execute.after']>,
          );
        }
        return { dispose: disposeNoop };
      },
    },
    session: {
      hook: async (name: string, callback: HookHandler<unknown>) => {
        const list = sessionHooks.get(name) ?? [];
        list.push(callback);
        sessionHooks.set(name, list);
        return { dispose: disposeNoop };
      },
      synthetic: async (input: SyntheticCall) => {
        syntheticCalls.push(input);
        return { id: `syn_${String(syntheticCalls.length)}` };
      },
      get: async ({ sessionID }: { sessionID: string }) => {
        const parentID = sessionParents.get(sessionID);
        return {
          id: sessionID,
          title: `Session ${sessionID}`,
          ...(parentID === undefined ? {} : { parentID }),
        };
      },
      context: async ({ sessionID }: { sessionID: string }) => {
        return sessionContexts.get(sessionID) ?? [];
      },
    },
    rpc: Object.assign(
      () => {
        throw new Error('RPC client call not wired in unit fake');
      },
      {
        register: async (
          definition: Rpc.PortableDefinition,
          handlers: Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>,
        ) => {
          rpcHandlers.set(definition.id, handlers);
          return {
            dispose: disposeNoop,
            events: {
              emit: async (name: string, data: unknown) => {
                rpcEvents.push({ rpcId: definition.id, name, data });
              },
            },
          };
        },
      },
    ),
  } as unknown as Plugin.Context;

  const runSessionHook = async <K extends keyof SessionHooks>(
    name: K,
    event: SessionHooks[K],
  ): Promise<void> => {
    const handlers = sessionHooks.get(name) ?? [];
    for (const handler of handlers) {
      await handler(event);
    }
  };

  const runToolBefore = async (
    event: ToolHooks['execute.before'],
  ): Promise<void> => {
    for (const handler of toolBeforeHooks) {
      await handler(event);
    }
  };

  const runToolAfter = async (
    event: ToolHooks['execute.after'],
  ): Promise<void> => {
    for (const handler of toolAfterHooks) {
      await handler(event);
    }
  };

  const runStep = async (
    sessionID: string,
    first = true,
  ): Promise<SessionStep> => {
    const event: SessionStep = {
      sessionID: sessionID as SessionStep['sessionID'],
      first,
      messages: [],
    };
    await runSessionHook('experimental.step', event);
    return event;
  };

  const runIdle = async (
    sessionID: string,
    background: SessionIdle['background'] = [],
  ): Promise<void> => {
    const event: SessionIdle = {
      sessionID: sessionID as SessionIdle['sessionID'],
      background,
    };
    await runSessionHook('experimental.idle', event);
  };

  const invokeTool = async (
    name: string,
    input: unknown,
    overrides: Partial<ToolContext> = {},
  ): Promise<Tool.Result> => {
    const registered = tools.get(name);
    if (registered === undefined) {
      throw new Error(`Tool not registered: ${name}`);
    }
    const controller = new AbortController();
    const context: ToolContext = {
      sessionID: 'ses_test' as ToolContext['sessionID'],
      agent: 'build' as ToolContext['agent'],
      messageID: 'msg_test' as ToolContext['messageID'],
      id: 'call_test' as ToolContext['id'],
      signal: controller.signal,
      progress: async () => {},
      tool: {
        call: () => {
          throw new Error('nested call unsupported in fake');
        },
      },
      ...overrides,
    };
    return registered.execute(input, context);
  };

  const invokeRpc = async (
    rpcId: string,
    method: string,
    input?: unknown,
  ): Promise<unknown> => {
    const handlers = rpcHandlers.get(rpcId);
    const handler = handlers?.[method];
    if (handler === undefined) {
      throw new Error(`RPC method not registered: ${rpcId}.${method}`);
    }
    const controller = new AbortController();
    return handler(input, {
      signal: controller.signal,
      error: (type: string, message: string, data?: unknown) => ({
        type,
        message,
        data,
      }),
    });
  };

  return {
    ctx,
    tools,
    skills,
    storage,
    syntheticCalls,
    rpcHandlers,
    rpcEvents,
    runSessionHook,
    runToolBefore,
    runToolAfter,
    runStep,
    runIdle,
    invokeTool,
    invokeRpc,
    commands,
    invokeCommand: async (name, input) => {
      const command = commands.get(name);
      if (command === undefined) {
        throw new Error(`Command not registered: ${name}`);
      }
      await command.execute({
        sessionID: input.sessionID,
        prompt: { text: input.text },
        delivery: 'steer',
      });
    },
    emitHostEvent,
    flushEvents,
    setSessionParent(sessionID: string, parentID: string) {
      sessionParents.set(sessionID, parentID);
    },
    setSessionContext(sessionID: string, messages: readonly unknown[]) {
      sessionContexts.set(sessionID, messages);
    },
    reloadSkills,
    reloadTools,
  };
}
