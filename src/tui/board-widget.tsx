import { For, Show, createMemo, createSignal } from 'solid-js';
import type { ResolvedTheme } from '@opencode/theme/tui';
import type { ModifiedFile } from '../extensions/modified-files/model.ts';
import { TODO_STATUS, type TodoItem } from '../extensions/todo/model.ts';
import {
  boardStatusColor,
  type CompactBoardRow,
  fileHref,
  formatCompactBoard,
  formatCompactFiles,
  formatVisualWidgetLine,
  modifiedFileColor,
} from './view-models.ts';

export interface ComposerTopWidgetProps {
  readonly theme: ResolvedTheme;
  readonly files: () => readonly ModifiedFile[];
  readonly cwd: () => string;
  readonly visualPendingCount: () => number;
  readonly visualConnected: () => boolean;
}

export interface SidebarBoardProps {
  readonly theme: ResolvedTheme;
  readonly items: () => readonly TodoItem[];
}

interface SidebarBoardRowProps {
  readonly theme: ResolvedTheme;
  readonly row: CompactBoardRow;
}

function SidebarBoardRow(props: SidebarBoardRowProps) {
  const color = boardStatusColor(props.theme, props.row.status);
  return (
    <box flexDirection="row" gap={0}>
      <text fg={color} flexShrink={0}>
        {` ${props.row.glyph} `}
      </text>
      <text fg={color} flexGrow={1} wrapMode="word">
        {props.row.content}
      </text>
    </box>
  );
}

export function SidebarBoard(props: SidebarBoardProps) {
  const [open, setOpen] = createSignal(true);
  const board = createMemo(() => formatCompactBoard(props.items()));
  const canCollapse = createMemo(() => props.items().length > 2);
  const expanded = createMemo(() => !canCollapse() || open());
  const remaining = createMemo(
    () =>
      props.items().filter(
        (item) =>
          item.status === TODO_STATUS.pending ||
          item.status === TODO_STATUS.inProgress,
      ).length,
  );
  return (
    <Show when={props.items().length > 0}>
      <box flexDirection="column">
        <box
          flexDirection="row"
          gap={1}
          onMouseDown={() => {
            if (canCollapse()) {
              setOpen(!open());
            }
          }}
        >
          <Show when={canCollapse()}>
            <text fg={props.theme.text.base}>{open() ? '▼' : '▶'}</text>
          </Show>
          <text fg={props.theme.text.base}>
            <strong>Work board</strong>
          </text>
          <Show when={canCollapse() && !open()}>
            <text fg={props.theme.text.muted}>
              {`(${String(remaining())} remaining)`}
            </text>
          </Show>
          <box flexGrow={1} />
          <text fg={props.theme.text.faint}>F9</text>
        </box>
        <Show when={expanded()}>
          <For each={board().visible}>
            {(row) => <SidebarBoardRow theme={props.theme} row={row} />}
          </For>
          <Show when={board().overflowHint !== undefined}>
            <text fg={props.theme.text.faint}>
              {` ${board().overflowHint}`}
            </text>
          </Show>
        </Show>
      </box>
    </Show>
  );
}

export function ComposerTopWidget(props: ComposerTopWidgetProps) {
  const files = createMemo(() => formatCompactFiles(props.cwd(), props.files()));
  const visualLine = createMemo(() =>
    formatVisualWidgetLine(props.visualPendingCount(), props.visualConnected()),
  );
  const hasAny = createMemo(
    () => files().visible.length > 0 || visualLine() !== undefined,
  );

  return (
    <Show when={hasAny()}>
      <box
        flexDirection="column"
        paddingLeft={1}
        paddingRight={1}
        marginBottom={1}
      >
        <Show when={files().visible.length > 0}>
          <box flexDirection="column">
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
          <box marginTop={files().visible.length > 0 ? 1 : 0}>
            <text fg={props.theme.text.feedback.info.base}>{visualLine()}</text>
          </box>
        </Show>
      </box>
    </Show>
  );
}
