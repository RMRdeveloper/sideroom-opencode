import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asRecord, completedToolCalls } from './session-history.ts';

describe('session history helpers', () => {
  it('extracts completed tool calls with input and metadata', () => {
    const calls = completedToolCalls([
      null,
      {
        type: 'assistant',
        content: [
          {
            type: 'tool',
            name: 'write',
            state: {
              status: 'completed',
              input: { path: 'a.ts' },
              metadata: { items: [1] },
            },
          },
          {
            type: 'tool',
            name: 'edit',
            state: { status: 'error', input: { path: 'b.ts' } },
          },
          { type: 'tool', name: 'read' },
          { type: 'text', text: 'hi' },
        ],
      },
      { type: 'assistant', content: 'not-array' },
      { type: 'user', content: [] },
      {
        type: 'assistant',
        content: [
          {
            type: 'tool',
            name: 'write',
            state: { status: 'completed', input: 'bad' },
          },
          {
            type: 'tool',
            name: 'edit',
            state: { status: 'completed', input: { path: 'c.ts' } },
          },
        ],
      },
    ]);
    assert.deepEqual(calls, [
      { name: 'write', input: { path: 'a.ts' }, metadata: { items: [1] } },
      { name: 'edit', input: { path: 'c.ts' }, metadata: undefined },
    ]);
  });

  it('returns records only for plain objects', () => {
    assert.equal(asRecord(null), undefined);
    assert.equal(asRecord([]), undefined);
    assert.equal(asRecord('x'), undefined);
    assert.deepEqual(asRecord({ a: 1 }), { a: 1 });
  });
});
