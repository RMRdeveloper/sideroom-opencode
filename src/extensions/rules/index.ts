import type { Plugin } from '@opencode/plugin';
import type { SideroomBus } from '../../shared/bus.ts';
import { registerRulesGuard } from './guard.ts';

export async function registerRules(
  ctx: Plugin.Context,
  bus: SideroomBus,
): Promise<void> {
  await registerRulesGuard(ctx, bus);
}
