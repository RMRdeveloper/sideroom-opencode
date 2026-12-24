import { For, Show, createMemo, createSignal } from 'solid-js';
import { useKeyboard } from '@opentui/solid';
import type { ResolvedTheme } from '@opencode/theme/tui';
import {
  displayModifiedPath,
  type ModifiedFile,
} from '../extensions/modified-files/model.ts';
import {
  ModalFooter,
  ModalHeader,
  type ModalHint,
} from './modal-chrome.tsx';
import {
  DETAIL_LIST_LIMIT,
  fileHref,
  formatVisibleRange,
  modifiedFileColor,
  scrollOffsetBy,
} from './view-models.ts';

export interface FilesOverlayProps {
  readonly theme: ResolvedTheme;
  readonly cwd: () => string;
  readonly files: () => readonly ModifiedFile[];
  readonly onClear: () => void;
  readonly onClose: () => void;
}

export function FilesOverlay(props: FilesOverlayProps) {
  const [offset, setOffset] = createSignal(0);
  const total = () => props.files().length;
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
      .files()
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
    if (key.name === 'escape' || key.name === 'f8') {
      props.onClose();
      return;
    }
    if (key.name === 'r' && !key.ctrl && !key.meta) {
      props.onClear();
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
    if (total() > 0) {
      hints.push({ key: 'R', label: 'clear history' });
    }
    hints.push({ key: 'Esc / F8', label: 'close' });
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
        title="Edited files"
        meta={`${String(total())} ${total() === 1 ? 'file' : 'files'}`}
        subtitle="Ctrl+Click a path to open it in your editor."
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
              No edited files in this session yet.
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
            {(file) => (
              <box
                flexDirection="row"
                gap={2}
                paddingLeft={1}
                paddingRight={1}
              >
                <text fg={modifiedFileColor(props.theme, file.toolName)}>
                  <strong>
                    {file.toolName === 'write' ? 'write' : 'edit '}
                  </strong>
                </text>
                <box flexGrow={1} minWidth={0}>
                  <text
                    fg={props.theme.markdown.link}
                    wrapMode="none"
                    truncate={true}
                  >
                    <a href={fileHref(file.path)}>
                      {displayModifiedPath(props.cwd(), file.path)}
                    </a>
                  </text>
                </box>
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
