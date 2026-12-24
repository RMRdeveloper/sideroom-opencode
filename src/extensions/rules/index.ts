import type { Plugin } from '@opencode/plugin';
import type { SideroomBus } from '../../shared/bus.ts';
import type { SideroomSettings } from '../../shared/config.ts';
import type { SessionEvents } from '../../shared/session-events.ts';
import { registerRulesGuard } from './guard.ts';

export interface RulesExtensionOptions {
  readonly sessionEvents?: SessionEvents;
  readonly isSessionRunning?: (sessionID: string) => boolean;
  readonly loadSettings?: () => SideroomSettings;
}

export async function registerRules(
  ctx: Plugin.Context,
  bus: SideroomBus,
  options: RulesExtensionOptions = {},
): Promise<void> {
  await registerRulesGuard(ctx, bus, options);
}
