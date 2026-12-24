import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  boardStatusColor,
  clampScrollOffset,
  digitOptionIndex,
  fileHref,
  formatAnswerSummary,
  formatBoardSummary,
  formatCompactBoard,
  formatCompactFiles,
  formatJevFooterLabel,
  formatVisibleRange,
  modifiedFileColor,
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
    assert.equal(compact.visible[0]?.glyph, '[•]');
    assert.ok(compact.visible.some((row) => row.id === '7'));
    assert.equal(compact.hiddenCount, 2);
    assert.equal(compact.overflowHint, '…+2 more');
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
    assert.equal(digitOptionIndex('', 4), undefined);
    assert.equal(digitOptionIndex('/', 4), undefined);
    assert.equal(digitOptionIndex(':', 4), undefined);
    assert.equal(digitOptionIndex('9', 9), 8);
    assert.equal(digitOptionIndex('9', 8), undefined);
  });

  it('handles empty compact views, every status glyph, and overflow hints', () => {
    assert.deepEqual(formatCompactBoard([]), {
      visible: [],
      hiddenCount: 0,
      overflowHint: undefined,
    });
    assert.deepEqual(formatCompactFiles('/repo', []), {
      visible: [],
      hiddenCount: 0,
      overflowHint: undefined,
    });
    const board = formatCompactBoard([
      { id: 'done', content: 'Done', status: 'completed' },
      { id: 'drop', content: 'Dropped', status: 'cancelled' },
      { id: 'wait', content: 'Waiting', status: 'pending' },
      { id: 'now', content: 'Working', status: 'in_progress' },
    ]);
    assert.deepEqual(
      board.visible.map((row) => [row.id, row.status, row.glyph]),
      [
        ['now', 'in_progress', '[•]'],
        ['wait', 'pending', '[ ]'],
        ['done', 'completed', '[✓]'],
        ['drop', 'cancelled', '[-]'],
      ],
    );
    assert.equal(board.hiddenCount, 0);
    assert.equal(board.overflowHint, undefined);
  });

  it('labels every Jev state and formats summaries for each status', () => {
    assert.equal(
      formatJevFooterLabel({ status: 'quota', model: 'm', calls: 4 }),
      'jev: quota (4)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'auth', model: 'm', calls: 2 }),
      'jev: bad key (F10)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'unavailable', model: 'm', calls: 7 }),
      'jev: error (7)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'noKey', model: 'm', calls: 9 }),
      'jev: off (F10)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'rateLimited', model: 'm', calls: 5 }),
      'jev: paused (5)',
    );
    assert.equal(
      formatJevFooterLabel({ status: 'ready', model: 'm', calls: 3 }),
      'jev: m (3)',
    );
    assert.equal(formatBoardSummary([]), '');
    assert.equal(
      formatBoardSummary([
        { id: 'a', content: 'a', status: 'pending' },
      ]),
      '1 queued',
    );
    assert.equal(
      formatBoardSummary([
        { id: 'a', content: 'a', status: 'completed' },
      ]),
      '1 done',
    );
    assert.equal(
      formatBoardSummary([
        { id: 'a', content: 'a', status: 'cancelled' },
      ]),
      '1 cancelled',
    );
    assert.equal(
      formatBoardSummary([
        { id: 'a', content: 'a', status: 'in_progress' },
      ]),
      '1 active',
    );
    assert.equal(
      formatAnswerSummary({
        id: 'q',
        value: 'a',
        label: 'Alpha',
        wasCustom: false,
        outOfScope: false,
        selections: [],
      }),
      'Alpha',
    );
  });

  it('maps theme colors for board statuses and modified files', () => {
    const theme = {
      text: {
        faint: 'faint',
        muted: 'muted',
        feedback: {
          warning: { base: 'warning' },
          success: { base: 'success' },
          info: { base: 'info' },
        },
      },
    } as never;
    assert.equal(boardStatusColor(theme, 'in_progress'), 'warning');
    assert.equal(boardStatusColor(theme, 'cancelled'), 'faint');
    assert.equal(boardStatusColor(theme, 'pending'), 'muted');
    assert.equal(boardStatusColor(theme, 'completed'), 'muted');
    assert.equal(modifiedFileColor(theme, 'write'), 'success');
    assert.equal(modifiedFileColor(theme, 'edit'), 'info');
  });

  it('clamps scroll offsets and hides or formats visible ranges at boundaries', () => {
    assert.equal(clampScrollOffset({ offset: 5, total: -2, limit: 3 }), 0);
    assert.equal(clampScrollOffset({ offset: 99, total: 5, limit: 0 }), 4);
    assert.equal(clampScrollOffset({ offset: -4, total: 5, limit: 10 }), 0);
    assert.equal(
      scrollOffsetBy({ offset: 0, total: 5, limit: 10, delta: 6 }),
      0,
    );
    assert.equal(
      formatVisibleRange({ offset: 0, count: 0, total: 10 }),
      undefined,
    );
    assert.equal(
      formatVisibleRange({ offset: 0, count: 5, total: 0 }),
      undefined,
    );
    assert.equal(
      formatVisibleRange({ offset: 99, count: 5, total: 20 }),
      '16–20 of 20',
    );
    assert.equal(
      formatVisibleRange({ offset: -3, count: 5, total: 20 }),
      '1–5 of 20',
    );
  });
});
