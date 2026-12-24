import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_ROOT } from '../../shared/paths.ts';
import {
  GUIDELINE_SKILL_PATH,
  GUIDELINES_TOOL_NAME,
  LANGUAGE_GUIDES,
  LANGUAGE_GUIDE_FILES,
  LANGUAGE_TARGET_LABELS,
  languageGuideEntryFor,
  languageGuideFor,
  LOCAL_GUIDELINES_PATHS,
  LOCAL_LANGUAGES_DIRS,
} from './catalog.ts';
import { GUIDELINES_REMINDER, GUIDELINES_REMINDER_HEADING } from './prompt.ts';

describe('guidelines catalog and prompt', () => {
  it('lists every language guide, label, and local path', () => {
    assert.equal(GUIDELINES_TOOL_NAME, 'sideroom_guidelines');
    assert.deepEqual(LOCAL_GUIDELINES_PATHS, [
      '.opencode/sideroom/guidelines.md',
      '.pi/sideroom/guidelines.md',
    ]);
    assert.deepEqual(LOCAL_LANGUAGES_DIRS, [
      '.opencode/sideroom/languages',
      '.pi/sideroom/languages',
    ]);
    assert.equal(
      GUIDELINE_SKILL_PATH,
      join(PACKAGE_ROOT, 'skills/sideroom-guidelines/SKILL.md'),
    );
    assert.deepEqual(
      LANGUAGE_GUIDES.map((guide) => [guide.fileName, guide.extensions]),
      [
        ['go.md', ['.go']],
        ['java.md', ['.java']],
        ['javascript.md', ['.js', '.jsx', '.mjs', '.cjs']],
        ['php-laravel.md', ['.php']],
        ['python.md', ['.py', '.pyi']],
        ['rust.md', ['.rs']],
        ['typescript.md', ['.ts', '.tsx', '.mts', '.cts']],
      ],
    );
    assert.deepEqual(LANGUAGE_GUIDE_FILES, [
      'go.md',
      'java.md',
      'javascript.md',
      'php-laravel.md',
      'python.md',
      'rust.md',
      'typescript.md',
    ]);
    assert.deepEqual(LANGUAGE_TARGET_LABELS, [
      '.go',
      '.java',
      '.js/.jsx/.mjs/.cjs',
      '.php',
      '.py/.pyi',
      '.rs',
      '.ts/.tsx/.mts/.cts',
    ]);
    for (const guide of LANGUAGE_GUIDES) {
      assert.equal(
        guide.path,
        join(
          PACKAGE_ROOT,
          'skills/sideroom-guidelines/references/languages',
          guide.fileName,
        ),
      );
    }
  });

  it('finds language guides case-insensitively across path styles', () => {
    const expected: Array<[string, string]> = [
      ['cmd/main.go', 'go.md'],
      ['src/Main.GO', 'go.md'],
      ['src/App.java', 'java.md'],
      ['src/app.js', 'javascript.md'],
      ['src/app.jsx', 'javascript.md'],
      ['src/app.mjs', 'javascript.md'],
      ['src/app.cjs', 'javascript.md'],
      ['src/app.php', 'php-laravel.md'],
      ['src/app.py', 'python.md'],
      ['src/app.pyi', 'python.md'],
      ['src/lib.rs', 'rust.md'],
      ['src/app.ts', 'typescript.md'],
      ['src/app.tsx', 'typescript.md'],
      ['src/app.mts', 'typescript.md'],
      ['src/app.cts', 'typescript.md'],
      ['src\\App.TSX', 'typescript.md'],
    ];
    for (const [path, fileName] of expected) {
      const guide = languageGuideEntryFor(path);
      assert.equal(guide?.fileName, fileName, path);
      assert.equal(languageGuideFor(path), guide?.path, path);
    }
    for (const path of ['README.md', 'src/app.txt', 'src/app.tsx.bak', 'src/.tsx.bak']) {
      assert.equal(languageGuideEntryFor(path), undefined, path);
      assert.equal(languageGuideFor(path), undefined, path);
    }
  });

  it('renders a reminder naming the skill and every guide', () => {
    assert.equal(
      GUIDELINES_REMINDER_HEADING,
      'Sideroom coding guidelines (always-on reminder):',
    );
    assert.ok(GUIDELINES_REMINDER.startsWith(`${GUIDELINES_REMINDER_HEADING}\n`));
    assert.ok(GUIDELINES_REMINDER.includes(GUIDELINE_SKILL_PATH));
    for (const guide of LANGUAGE_GUIDES) {
      assert.ok(
        GUIDELINES_REMINDER.includes(`${guide.extensions.join('/')} ${guide.path}`),
        guide.fileName,
      );
    }
    assert.ok(GUIDELINES_REMINDER.includes('sideroom_guidelines'));
    assert.ok(GUIDELINES_REMINDER.includes('Only full loads without truncation count.'));
  });
});
