import { For, Show } from 'solid-js';
import type { ResolvedTheme } from '@opencode/theme/tui';

export interface ModalHeaderProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly meta?: string;
  readonly subtitle?: string;
  readonly closeLabel?: string;
  readonly onClose?: () => void;
}

export function ModalHeader(props: ModalHeaderProps) {
  return (
    <box flexDirection="column" gap={0}>
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        gap={2}
      >
        <box
          flexDirection="row"
          alignItems="center"
          gap={2}
          flexGrow={1}
          minWidth={0}
        >
          <text fg={props.theme.text.base} wrapMode="none">
            <strong>{props.title}</strong>
          </text>
          <Show when={props.meta !== undefined && props.meta.length > 0}>
            <text fg={props.theme.text.muted} wrapMode="none" truncate={true}>
              {props.meta ?? ''}
            </text>
          </Show>
        </box>
        <Show when={props.onClose !== undefined}>
          <box flexShrink={0} onMouseUp={() => props.onClose?.()}>
            <text fg={props.theme.text.muted}>{props.closeLabel ?? 'esc'}</text>
          </box>
        </Show>
      </box>
      <Show when={props.subtitle !== undefined && props.subtitle.length > 0}>
        <text fg={props.theme.text.muted} wrapMode="word">
          {props.subtitle ?? ''}
        </text>
      </Show>
    </box>
  );
}

export interface ModalHint {
  readonly key: string;
  readonly label: string;
}

export interface ModalFooterProps {
  readonly theme: ResolvedTheme;
  readonly hints: readonly ModalHint[];
  readonly status?: string;
}

export function ModalFooter(props: ModalFooterProps) {
  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      gap={2}
      flexShrink={0}
    >
      <box flexDirection="row" gap={2} flexWrap="wrap" flexGrow={1}>
        <For each={props.hints}>
          {(hint) => (
            <box flexDirection="row" gap={1}>
              <text fg={props.theme.text.base}>
                <strong>{hint.key}</strong>
              </text>
              <text fg={props.theme.text.muted}>{hint.label}</text>
            </box>
          )}
        </For>
      </box>
      <Show when={props.status !== undefined && props.status.length > 0}>
        <text fg={props.theme.text.faint}>{props.status ?? ''}</text>
      </Show>
    </box>
  );
}
