import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ASK_PROMPT } from '../extensions/ask/index.ts';
import { VOICE_SCOPE } from '../extensions/persona/prompt.ts';
import { TODO_PROMPT } from '../extensions/todo/index.ts';
import { TOOL_TEXT_VOICE_NOTE } from './voice-text.ts';

describe('voice-text contract', () => {
  it('propagates the shared Sideroom voice note to ask, todo, and persona', () => {
    assert.ok(ASK_PROMPT.includes(TOOL_TEXT_VOICE_NOTE));
    assert.ok(TODO_PROMPT.includes(TOOL_TEXT_VOICE_NOTE));
    assert.match(VOICE_SCOPE, /Sideroom tools/);
  });
});
