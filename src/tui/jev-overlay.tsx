import type { Context } from '@opencode/plugin/tui/context';
import type { JevSnapshot } from '../extensions/jev/index.ts';

export interface JevDialogActions {
  readonly getState: () => Promise<JevSnapshot>;
  readonly setKey: (apiKey: string) => Promise<JevSnapshot>;
  readonly clearKey: () => Promise<JevSnapshot>;
  readonly retry: () => Promise<JevSnapshot>;
}

export async function openJevMenu(
  context: Context,
  actions: JevDialogActions,
): Promise<void> {
  const snapshot = await actions.getState();
  const originText =
    snapshot.origin === 'environment'
      ? 'TYPESAFE_API_KEY env'
      : snapshot.origin === 'config'
        ? 'sideroom.json'
        : 'not configured';
  const summary = `Status: ${snapshot.status} · Model: ${snapshot.model} · Calls: ${String(snapshot.calls)} · Key: ${originText} · Cutoff: ${String(snapshot.cutoff)} · Gate: ${String(snapshot.gate)}`;

  const choice = await context.ui.dialog.select({
    title: 'Sideroom Jev (F10)',
    placeholder: summary,
    options: [
      {
        title: 'Set or update API key',
        value: 'set',
        description: 'Save TypeSafe API key to owner-only sideroom.json',
      },
      {
        title: 'Retry / rearm Jev',
        value: 'retry',
        description: 'Reset transient failure and rate-limit state',
      },
      {
        title: 'Clear stored API key',
        value: 'clear',
        description: 'Remove saved key from sideroom.json',
      },
      {
        title: 'View details',
        value: 'info',
        description: summary,
      },
    ],
  });

  if (choice === 'set') {
    const key = await context.ui.dialog.prompt({
      title: 'TypeSafe API key for Jev',
      description: 'Stored with 0600 permissions outside your repository.',
      placeholder: 'ts_...',
    });
    if (key !== undefined && key.trim().length > 0) {
      await actions.setKey(key.trim());
      context.ui.toast.show({
        message: 'Jev API key saved.',
        variant: 'success',
      });
    }
    return;
  }

  if (choice === 'retry') {
    await actions.retry();
    context.ui.toast.show({
      message: 'Jev rearmed for this session.',
      variant: 'info',
    });
    return;
  }

  if (choice === 'clear') {
    await actions.clearKey();
    context.ui.toast.show({
      message: 'Stored Jev API key cleared.',
      variant: 'info',
    });
    return;
  }

  if (choice === 'info') {
    const muted =
      snapshot.mutedRules.length > 0
        ? `\nMuted rules: ${snapshot.mutedRules.join(', ')}`
        : '';
    await context.ui.dialog.alert({
      title: 'Jev status',
      message: `${summary}${muted}`,
    });
  }
}
