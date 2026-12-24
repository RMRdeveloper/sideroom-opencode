import type { Plugin } from '@opencode/plugin';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { EXPLAIN_REMINDER, EXPLAIN_REMINDER_HEADING } from './prompt.ts';

export async function registerExplain(ctx: Plugin.Context): Promise<void> {
  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(
      event.system,
      EXPLAIN_REMINDER_HEADING,
      EXPLAIN_REMINDER,
    );
  });
}
