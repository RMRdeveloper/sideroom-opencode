import { pathToFileURL } from 'node:url';
import type { ResolvedTheme } from '@opencode/theme/tui';
import type { RGBA } from '@opentui/core';
import type { AskAnswer } from '../extensions/ask/model.ts';
import {
  displayModifiedPath,
  type ModifiedFile,
} from '../extensions/modified-files/model.ts';
import { TODO_STATUS, type TodoItem } from '../extensions/todo/model.ts';

const COMPACT_BOARD_LIMIT = 5;
const COMPACT_FILES_LIMIT = 5;
export const DETAIL_LIST_LIMIT = 12;

export interface ScrollClampInput {
  readonly offset: number;
  readonly total: number;
  readonly limit: number;
}

export interface ScrollOffsetInput extends ScrollClampInput {
  readonly delta: number;
}

export interface VisibleRangeInput {
  readonly offset: number;
  readonly count: number;
  readonly total: number;
}

const STATUS_GLYPH: Readonly<Record<TodoItem['status'], string>> = {
  [TODO_STATUS.inProgress]: '▸',
  [TODO_STATUS.pending]: '○',
  [TODO_STATUS.completed]: '✓',
  [TODO_STATUS.cancelled]: '×',
};

export interface CompactBoardRow {
  readonly id: string;
  readonly status: TodoItem['status'];
  readonly glyph: string;
  readonly content: string;
}

export interface CompactBoardView {
  readonly visible: readonly CompactBoardRow[];
  readonly hiddenCount: number;
  readonly overflowHint: string | undefined;
}

export interface CompactFileRow {
  readonly path: string;
  readonly toolName: ModifiedFile['toolName'];
  readonly display: string;
}

export interface CompactFilesView {
  readonly visible: readonly CompactFileRow[];
  readonly hiddenCount: number;
  readonly overflowHint: string | undefined;
}

export function formatCompactBoard(
  items: readonly TodoItem[],
): CompactBoardView {
  if (items.length === 0) {
    return { visible: [], hiddenCount: 0, overflowHint: undefined };
  }

  const inProgress = items.filter(
    (item) => item.status === TODO_STATUS.inProgress,
  );
  const pending = items.filter((item) => item.status === TODO_STATUS.pending);
  const resolved = items.filter(
    (item) =>
      item.status === TODO_STATUS.completed ||
      item.status === TODO_STATUS.cancelled,
  );

  const selectedIds = new Set<string>();
  const addUpToCap = (group: readonly TodoItem[]) => {
    for (const item of group) {
      if (selectedIds.size >= COMPACT_BOARD_LIMIT) {
        break;
      }
      selectedIds.add(item.id);
    }
  };

  addUpToCap(inProgress);
  addUpToCap(pending);
  addUpToCap(resolved);

  const visible = [...inProgress, ...pending, ...resolved]
    .filter((item) => selectedIds.has(item.id))
    .map((item) => ({
      id: item.id,
      status: item.status,
      glyph: STATUS_GLYPH[item.status],
      content: item.content,
    }));

  const hiddenCount = Math.max(0, items.length - visible.length);
  const overflowHint =
    hiddenCount > 0 ? `…+${String(hiddenCount)} more` : undefined;

  return { visible, hiddenCount, overflowHint };
}

export function formatCompactFiles(
  cwd: string,
  files: readonly ModifiedFile[],
): CompactFilesView {
  if (files.length === 0) {
    return { visible: [], hiddenCount: 0, overflowHint: undefined };
  }

  const visible = files.slice(0, COMPACT_FILES_LIMIT).map((file) => ({
    path: file.path,
    toolName: file.toolName,
    display: displayModifiedPath(cwd, file.path),
  }));
  const hiddenCount = Math.max(0, files.length - visible.length);
  const overflowHint =
    hiddenCount > 0
      ? `…+${String(hiddenCount)} more · F8: view all`
      : undefined;

  return { visible, hiddenCount, overflowHint };
}

export function formatJevFooterLabel(snapshot: {
  readonly status: string;
  readonly model: string;
  readonly calls: number;
}): string {
  if (snapshot.status === 'noKey') {
    return 'jev: off (F10)';
  }
  if (snapshot.status === 'rateLimited') {
    return `jev: paused (${String(snapshot.calls)})`;
  }
  if (snapshot.status === 'quota') {
    return `jev: quota (${String(snapshot.calls)})`;
  }
  if (snapshot.status === 'auth') {
    return 'jev: bad key (F10)';
  }
  if (snapshot.status === 'unavailable') {
    return `jev: error (${String(snapshot.calls)})`;
  }
  return `jev: ${snapshot.model} (${String(snapshot.calls)})`;
}

export function formatVisualWidgetLine(
  pendingCount: number,
  connected: boolean,
): string | undefined {
  if (pendingCount === 0) {
    return undefined;
  }
  const noun = pendingCount === 1 ? 'browser element' : 'browser elements';
  const suffix = connected ? 'F7: review' : 'disconnected · F7: review';
  return `${String(pendingCount)} ${noun} queued · ${suffix}`;
}

export function fileHref(path: string): string {
  return pathToFileURL(path).href;
}

export function boardStatusColor(
  theme: ResolvedTheme,
  status: TodoItem['status'],
): RGBA {
  if (status === TODO_STATUS.inProgress) {
    return theme.text.action.primary.base;
  }
  if (status === TODO_STATUS.completed) {
    return theme.text.feedback.success.muted;
  }
  if (status === TODO_STATUS.cancelled) {
    return theme.text.faint;
  }
  return theme.text.muted;
}

export function formatBoardProgress(items: readonly TodoItem[]): string {
  const completed = items.filter(
    (item) => item.status === TODO_STATUS.completed,
  ).length;
  return `${String(completed)}/${String(items.length)}`;
}

export function modifiedFileColor(
  theme: ResolvedTheme,
  toolName: ModifiedFile['toolName'],
): RGBA {
  if (toolName === 'write') {
    return theme.text.feedback.success.base;
  }
  return theme.text.feedback.info.base;
}

export function formatBoardSummary(items: readonly TodoItem[]): string {
  const active = items.filter(
    (item) => item.status === TODO_STATUS.inProgress,
  ).length;
  const queued = items.filter(
    (item) => item.status === TODO_STATUS.pending,
  ).length;
  const completed = items.filter(
    (item) => item.status === TODO_STATUS.completed,
  ).length;
  const cancelled = items.filter(
    (item) => item.status === TODO_STATUS.cancelled,
  ).length;
  const parts: string[] = [];
  if (active > 0) {
    parts.push(`${String(active)} active`);
  }
  if (queued > 0) {
    parts.push(`${String(queued)} queued`);
  }
  if (completed > 0) {
    parts.push(`${String(completed)} done`);
  }
  if (cancelled > 0) {
    parts.push(`${String(cancelled)} cancelled`);
  }
  return parts.join(' · ');
}

export function formatAnswerSummary(answer: AskAnswer): string {
  if (answer.selections !== undefined && answer.selections.length > 0) {
    return answer.selections.map((selection) => selection.label).join(', ');
  }
  return answer.label;
}

export function clampScrollOffset({
  offset,
  total,
  limit,
}: ScrollClampInput): number {
  const maxOffset = Math.max(0, total - Math.max(1, limit));
  return Math.min(Math.max(offset, 0), maxOffset);
}

export function scrollOffsetBy({
  offset,
  total,
  limit,
  delta,
}: ScrollOffsetInput): number {
  return clampScrollOffset({ offset: offset + delta, total, limit });
}

export function formatVisibleRange({
  offset,
  count,
  total,
}: VisibleRangeInput): string | undefined {
  if (count <= 0 || total <= count) {
    return undefined;
  }
  const clamped = clampScrollOffset({ offset, total, limit: count });
  const start = clamped + 1;
  const end = Math.min(clamped + count, total);
  return `${String(start)}–${String(end)} of ${String(total)}`;
}

export function digitOptionIndex(
  sequence: string,
  optionCount: number,
): number | undefined {
  if (sequence.length !== 1) {
    return undefined;
  }
  const code = sequence.charCodeAt(0);
  if (code < 49 || code > 57) {
    return undefined;
  }
  const index = code - 49;
  if (index >= optionCount) {
    return undefined;
  }
  return index;
}
