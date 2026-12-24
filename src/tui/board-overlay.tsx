import { For, Show, createMemo, createSignal } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import type { ResolvedTheme } from '@opencode/theme/tui';
import { TODO_STATUS, type TodoItem } from '../extensions/todo/model.ts';
import {
  ModalFooter,
  ModalHeader,
  type ModalHint,
} from './modal-chrome.tsx';
import {
  DETAIL_LIST_LIMIT,
  boardStatusColor,
  formatBoardSummary,
  formatVisibleRange,
  scrollOffsetBy,
} from './view-models.ts';

export interface BoardOverlayProps {
  readonly theme: ResolvedTheme;
  readonly items: () => readonly TodoItem[];
  readonly onClose: () => void;
}

const GLYPH: Readonly<Record<TodoItem['status'], string>> = {
  [TODO_STATUS.inProgress]: '▸',
  [TODO_STATUS.pending]: '○',
  [TODO_STATUS.completed]: '✓',
  [TODO_STATUS.cancelled]: '×',
};

export function BoardOverlay(props: BoardOverlayProps) {
  const [offset, setOffset] = createSignal(0);
  const total = () => props.items().length;
  const currentOffset = createMemo(() =>
    scrollOffsetBy({
      offset: offset(),
      total: total(),
      limit: DETAIL_LIST_LIMIT,
      delta: 0,
    }),
  );
  const visible = createMemo(() =>
    props
      .items()
      .slice(currentOffset(), currentOffset() + DETAIL_LIST_LIMIT),
  );
  const scroll = (delta: number) => {
    setOffset((value) =>
      scrollOffsetBy({
        offset: value,
        total: total(),
        limit: DETAIL_LIST_LIMIT,
        delta,
      }),
    );
  };

  useKeyboard((key) => {
    if (key.name === 'escape' || key.name === 'f9') {
      props.onClose();
      return;
    }
    if (key.name === 'up' || key.name === 'k') {
      scroll(-1);
      return;
    }
    if (key.name === 'down' || key.name === 'j') {
      scroll(1);
      return;
    }
    if (key.name === 'pageup') {
      scroll(-DETAIL_LIST_LIMIT);
      return;
    }
    if (key.name === 'pagedown') {
      scroll(DETAIL_LIST_LIMIT);
      return;
    }
    if (key.name === 'home') {
      setOffset(0);
      return;
    }
    if (key.name === 'end') {
      setOffset(Math.max(0, total() - DETAIL_LIST_LIMIT));
    }
  });

  const footerHints = createMemo<readonly ModalHint[]>(() => {
    const hints: ModalHint[] = [];
    if (total() > DETAIL_LIST_LIMIT) {
      hints.push({ key: '↑↓', label: 'scroll' });
    }
    hints.push({ key: 'Esc / F9', label: 'close' });
    return hints;
  });
  const status = createMemo(() =>
    formatVisibleRange({
      offset: currentOffset(),
      count: visible().length,
      total: total(),
    }),
  );

  return (
    <box
      flexDirection="column"
      paddingLeft={3}
      paddingRight={3}
      paddingBottom={1}
      gap={1}
    >
      <ModalHeader
        theme={props.theme}
        title="Work board"
        meta={formatBoardSummary(props.items())}
        subtitle="Read-only tasks for this session."
        onClose={props.onClose}
      />
      <Show
        when={visible().length > 0}
        fallback={
          <box
            border={['top', 'bottom']}
            borderColor={props.theme.border.base}
            paddingTop={1}
            paddingBottom={1}
            paddingLeft={1}
            paddingRight={1}
          >
            <text fg={props.theme.text.muted}>
              No tasks on the board yet.
            </text>
          </box>
        }
      >
        <box
          flexDirection="column"
          border={['top', 'bottom']}
          borderColor={props.theme.border.base}
          paddingTop={1}
          paddingBottom={1}
        >
          <For each={visible()}>
            {(item) => (
              <box
                flexDirection="row"
                gap={2}
                paddingLeft={1}
                paddingRight={1}
              >
                <text fg={boardStatusColor(props.theme, item.status)}>
                  <strong>{GLYPH[item.status]}</strong>
                </text>
                <box flexGrow={1} minWidth={0}>
                  <text
                    fg={boardStatusColor(props.theme, item.status)}
                    wrapMode="none"
                    truncate={true}
                  >
                    {item.content}
                  </text>
                </box>
                <text fg={props.theme.text.faint} wrapMode="none">
                  {item.id}
                </text>
              </box>
            )}
          </For>
        </box>
      </Show>
      <ModalFooter
        theme={props.theme}
        hints={footerHints()}
        status={status()}
      />
    </box>
  );
}
