import type { Plugin } from '@opencode/plugin';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { PERSONA_HEADING, PERSONA_PROMPT } from './prompt.ts';

export async function registerPersona(ctx: Plugin.Context): Promise<void> {
  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(event.system, PERSONA_HEADING, PERSONA_PROMPT);
  });
}
