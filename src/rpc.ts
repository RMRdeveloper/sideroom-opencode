import { Rpc } from '@opencode/schema/rpc';

const AnyObjectSchema = { type: 'object' } as const;

export const SideroomRpc = Rpc.define({
  id: 'sideroom',
  methods: {
    tuiAttach: {
      input: {
        type: 'object',
        properties: {
          clientId: { type: 'string' },
          activeSessionID: { type: 'string' },
        },
        required: ['clientId'],
      },
      output: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    },
    tuiDetach: {
      input: {
        type: 'object',
        properties: { clientId: { type: 'string' } },
        required: ['clientId'],
      },
      output: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    },
    getBoard: {
      input: {
        type: 'object',
        properties: { sessionID: { type: 'string' } },
        required: ['sessionID'],
      },
      output: AnyObjectSchema,
    },
    getModifiedFiles: {
      input: {
        type: 'object',
        properties: { sessionID: { type: 'string' } },
        required: ['sessionID'],
      },
      output: AnyObjectSchema,
    },
    clearModifiedFiles: {
      input: {
        type: 'object',
        properties: { sessionID: { type: 'string' } },
        required: ['sessionID'],
      },
      output: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    },
    getPendingAsk: {
      input: {
        type: 'object',
        properties: { sessionID: { type: 'string' } },
        required: ['sessionID'],
      },
      output: AnyObjectSchema,
    },
    submitAsk: {
      input: AnyObjectSchema,
      output: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    },
    getJevState: {
      input: AnyObjectSchema,
      output: AnyObjectSchema,
    },
    setJevKey: {
      input: {
        type: 'object',
        properties: { apiKey: { type: 'string' } },
        required: ['apiKey'],
      },
      output: AnyObjectSchema,
    },
    clearJevKey: {
      input: AnyObjectSchema,
      output: AnyObjectSchema,
    },
    retryJev: {
      input: AnyObjectSchema,
      output: AnyObjectSchema,
    },
    getConfigWarnings: {
      input: AnyObjectSchema,
      output: AnyObjectSchema,
    },
  },
  events: {
    boardUpdated: { schema: AnyObjectSchema },
    filesUpdated: { schema: AnyObjectSchema },
    askRequested: { schema: AnyObjectSchema },
    askResolved: { schema: AnyObjectSchema },
    jevUpdated: { schema: AnyObjectSchema },
  },
});

export type SideroomRpcDefinition = typeof SideroomRpc;
