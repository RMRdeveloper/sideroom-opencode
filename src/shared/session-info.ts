import type { Plugin } from '@opencode/plugin';

export async function sessionParentID(
  ctx: Pick<Plugin.Context, 'session'>,
  sessionID: string,
): Promise<string | undefined> {
  const session = await ctx.session.get({ sessionID: sessionID as never });
  const parentID = session.parentID;
  if (typeof parentID !== 'string' || parentID.length === 0) {
    return undefined;
  }
  return parentID;
}
