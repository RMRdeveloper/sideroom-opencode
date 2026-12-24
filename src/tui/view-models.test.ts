import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampScrollOffset,
  digitOptionIndex,
  fileHref,
  formatAnswerSummary,
  formatBoardProgress,
  formatBoardSummary,
  formatCompactBoard,
  formatCompactFiles,
  formatJevFooterLabel,
  formatVisibleRange,
  formatVisualWidgetLine,
  scrollOffsetBy,
} from './view-models.ts';

describe('TUI view-models', () => {
  it('caps compact board to 5 rows, prioritizing open items and keeping in_progress visible', () => {
    const items = [
      { id: '1', content: 'Done 1', status: 'completed' as const },
      { id: '2', content: 'Done 2', status: 'completed' as const },
      { id: '3', content: 'Pending 1', status: 'pending' as const },
      { id: '4', content: 'Pending 2', status: 'pending' as const },
      { id: '5', content: 'Pending 3', status: 'pending' as const },
      { id: '6', content: 'Pending 4', status: 'pending' as const },
      { id: '7', content: 'Active now', status: 'in_progress' as const },
    ];
    const compact = formatCompactBoard(items);
    assert.equal(compact.visible.length, 5);
    assert.equal(compact.visible[0]?.id, '7');
    assert.ok(compact.visible.some((row) => row.id === '7'));
    assert.equal(compact.hiddenCount, 2);
    assert.equal(compact.overflowHint, '…+2 more');
    assert.equal(formatBoardProgress(items), '2/7');
  });

  it('caps compact edited files to 5 recent paths and marks external paths', () => {
    const files = [
      { path: '/repo/src/a.ts', toolName: 'edit' as const },
      { path: '/repo/src/b.ts', toolName: 'write' as const },
      { path: '/outside/c.ts', toolName: 'edit' as const },
      { path: '/repo/src/d.ts', toolName: 'edit' as const },
      { path: '/repo/src/e.ts', toolName: 'edit' as const },
      { path: '/repo/src/f.ts', toolName: 'write' as const },
    ];
    const compact = formatCompactFiles('/repo', files);
    assert.equal(compact.visible.length, 5);
    assert.equal(compact.visible[0]?.display, 'src/a.ts');
    assert.equal(compact.visible[2]?.display, 'external: /outside/c.ts');
    assert.equal(compact.hiddenCount, 1);
    assert.match(compact.overflowHint ?? '', /\+1 more · F8: view all/);
  });

  it('formats Jev footer status label cleanly', () => {
    assert.equal(
      formatJevFooterLabel({ status: 'noKey', model: 'jev-latest', calls: 0 }),
      'jev: off (F10)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'ready', model: 'jev-latest', calls: 3 }),
      'jev: jev-latest (3)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'rateLimited', model: 'jev-latest', calls: 5 }),
      'jev: paused (5)',
    );
  });

  it('formats visual context pending bar when selections exist', () => {
    assert.equal(formatVisualWidgetLine(0, false), undefined);
    assert.match(
      formatVisualWidgetLine(2, true) ?? '',
      /2 browser elements.*F7/,
    );
  });

  it('builds file URLs for linked edited paths', () => {
    assert.equal(fileHref('/repo/src/app.ts'), 'file:///repo/src/app.ts');
    assert.equal(
      fileHref('/repo/src/my file.ts'),
      'file:///repo/src/my%20file.ts',
    );
  });

  it('summarizes board statuses for modal headers', () => {
    assert.equal(formatBoardSummary([]), '');
    assert.equal(
      formatBoardSummary([
        { id: '1', content: 'a', status: 'in_progress' },
        { id: '2', content: 'b', status: 'pending' },
        { id: '3', content: 'c', status: 'completed' },
        { id: '4', content: 'd', status: 'cancelled' },
        { id: '5', content: 'e', status: 'in_progress' },
      ]),
      '2 active · 1 queued · 1 done · 1 cancelled',
    );
  });

  it('summarizes single, multiple, and custom answers', () => {
    assert.equal(
      formatAnswerSummary({
        id: 'q',
        value: 'a',
        label: 'Alpha',
        wasCustom: false,
        outOfScope: false,
        index: 1,
      }),
      'Alpha',
    );
    assert.equal(
      formatAnswerSummary({
        id: 'q',
        value: 'a',
        label: 'Alpha',
        wasCustom: false,
        outOfScope: false,
        selections: [
          { value: 'a', label: 'Alpha', index: 1 },
          { value: 'b', label: 'Beta', index: 2 },
        ],
      }),
      'Alpha, Beta',
    );
    assert.equal(
      formatAnswerSummary({
        id: 'q',
        value: 'other',
        label: 'My custom',
        wasCustom: true,
        outOfScope: false,
      }),
      'My custom',
    );
  });

  it('clamps and pages overlay scroll offsets', () => {
    assert.equal(clampScrollOffset({ offset: -3, total: 20, limit: 12 }), 0);
    assert.equal(clampScrollOffset({ offset: 99, total: 20, limit: 12 }), 8);
    assert.equal(
      scrollOffsetBy({ offset: 0, total: 20, limit: 12, delta: 12 }),
      8,
    );
    assert.equal(
      scrollOffsetBy({ offset: 8, total: 20, limit: 12, delta: -1 }),
      7,
    );
    assert.equal(
      scrollOffsetBy({ offset: 0, total: 5, limit: 12, delta: 1 }),
      0,
    );
    assert.equal(
      formatVisibleRange({ offset: 0, count: 12, total: 20 }),
      '1–12 of 20',
    );
    assert.equal(
      formatVisibleRange({ offset: 8, count: 12, total: 20 }),
      '9–20 of 20',
    );
    assert.equal(
      formatVisibleRange({ offset: 0, count: 5, total: 5 }),
      undefined,
    );
  });

  it('maps digit keys to option indexes within range', () => {
    assert.equal(digitOptionIndex('1', 4), 0);
    assert.equal(digitOptionIndex('4', 4), 3);
    assert.equal(digitOptionIndex('5', 4), undefined);
    assert.equal(digitOptionIndex('0', 4), undefined);
    assert.equal(digitOptionIndex('12', 4), undefined);
  });
});
