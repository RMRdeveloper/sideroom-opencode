import { For, Show, createMemo } from 'solid-js';
import type { ResolvedTheme } from '@opencode/theme/tui';
import type { ModifiedFile } from '../extensions/modified-files/model.ts';
import type { TodoItem } from '../extensions/todo/model.ts';
import {
  boardStatusColor,
  fileHref,
  formatCompactBoard,
  formatCompactFiles,
  formatVisualWidgetLine,
  modifiedFileColor,
} from './view-models.ts';

export interface ComposerTopWidgetProps {
  readonly theme: ResolvedTheme;
  readonly items: () => readonly TodoItem[];
  readonly files: () => readonly ModifiedFile[];
  readonly cwd: () => string;
  readonly visualPendingCount: () => number;
  readonly visualConnected: () => boolean;
}

export function ComposerTopWidget(props: ComposerTopWidgetProps) {
  const board = createMemo(() => formatCompactBoard(props.items()));
  const files = createMemo(() => formatCompactFiles(props.cwd(), props.files()));
  const visualLine = createMemo(() =>
    formatVisualWidgetLine(props.visualPendingCount(), props.visualConnected()),
  );
  const hasAny = createMemo(
    () =>
      board().visible.length > 0 ||
      files().visible.length > 0 ||
      visualLine() !== undefined,
  );

  return (
    <Show when={hasAny()}>
      <box
        flexDirection="column"
        paddingLeft={1}
        paddingRight={1}
        marginBottom={1}
      >
        <Show when={board().visible.length > 0}>
          <box flexDirection="column">
            <box flexDirection="row" justifyContent="space-between">
              <text fg={props.theme.text.muted}>
                {`Work board (${String(props.items().length)})`}
              </text>
              <text fg={props.theme.text.faint}>F9</text>
            </box>
            <For each={board().visible}>
              {(row) => (
                <text fg={boardStatusColor(props.theme, row.status)}>
                  {`${row.glyph} ${row.content}`}
                </text>
              )}
            </For>
            <Show when={board().overflowHint !== undefined}>
              <text fg={props.theme.text.faint}>{board().overflowHint}</text>
            </Show>
          </box>
        </Show>

        <Show when={files().visible.length > 0}>
          <box
            flexDirection="column"
            marginTop={board().visible.length > 0 ? 1 : 0}
          >
            <box flexDirection="row" justifyContent="space-between">
              <text fg={props.theme.text.muted}>
                {`Edited files (${String(props.files().length)})`}
              </text>
              <text fg={props.theme.text.faint}>F8</text>
            </box>
            <For each={files().visible}>
              {(file) => (
                <box flexDirection="row" gap={1}>
                  <text fg={modifiedFileColor(props.theme, file.toolName)}>
                    <strong>{file.toolName === 'write' ? '+' : '~'}</strong>
                  </text>
                  <box flexGrow={1} minWidth={0}>
                    <text fg={props.theme.markdown.link} wrapMode="word">
                      <a href={fileHref(file.path)}>{file.display}</a>
                    </text>
                  </box>
                </box>
              )}
            </For>
            <Show when={files().overflowHint !== undefined}>
              <text fg={props.theme.text.faint}>{files().overflowHint}</text>
            </Show>
          </box>
        </Show>

        <Show when={visualLine() !== undefined}>
          <box marginTop={1}>
            <text fg={props.theme.text.feedback.info.base}>{visualLine()}</text>
          </box>
        </Show>
      </box>
    </Show>
  );
}
