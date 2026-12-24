import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  GUIDELINE_SKILL_PATH,
  LANGUAGE_GUIDES,
} from './catalog.ts';
import { executeGuidelines } from './execute.ts';

type Guide = (typeof LANGUAGE_GUIDES)[number];

const typescriptGuide = LANGUAGE_GUIDES.find(
  (guide) => guide.fileName === 'typescript.md',
) as Guide;
const pythonGuide = LANGUAGE_GUIDES.find(
  (guide) => guide.fileName === 'python.md',
) as Guide;

function documents(): Map<string, string> {
  return new Map([
    [GUIDELINE_SKILL_PATH, 'skill document'],
    [typescriptGuide.path, 'typescript document'],
    [pythonGuide.path, 'python document'],
  ]);
}

describe('guidelines execution', () => {
  it('loads the skill and unique language guides, trimming targets', () => {
    const read = (path: string): string => documents().get(path) ?? '';
    const result = executeGuidelines('  src/app.ts  ', {
      readDocument: read,
    });
    assert.deepEqual(result.details.paths, [
      GUIDELINE_SKILL_PATH,
      typescriptGuide.path,
    ]);
    assert.deepEqual(result.content, [
      { type: 'text', text: 'skill document' },
      { type: 'text', text: 'typescript document' },
    ]);

    const batch = executeGuidelines(
      ['  src/app.ts  ', 'src/other.ts', '   ', 'src/script.py'],
      { readDocument: read },
    );
    assert.deepEqual(batch.details.paths, [
      GUIDELINE_SKILL_PATH,
      typescriptGuide.path,
      pythonGuide.path,
    ]);

    const unsupported = executeGuidelines('README.md', { readDocument: read });
    assert.deepEqual(unsupported.details.paths, [GUIDELINE_SKILL_PATH]);
  });

  it('respects loaded documents, force reloads, and reports already-loaded state', () => {
    const read = (path: string): string => documents().get(path) ?? '';
    const skillOnly = executeGuidelines('src/app.ts', {
      readDocument: read,
      loadedPaths: new Set([GUIDELINE_SKILL_PATH]),
    });
    assert.deepEqual(skillOnly.details.paths, [typescriptGuide.path]);

    const guideOnly = executeGuidelines('src/app.ts', {
      readDocument: read,
      loadedPaths: new Set([typescriptGuide.path]),
    });
    assert.deepEqual(guideOnly.details.paths, [GUIDELINE_SKILL_PATH]);

    const none = executeGuidelines('src/app.ts', {
      readDocument: read,
      loadedPaths: new Set([GUIDELINE_SKILL_PATH, typescriptGuide.path]),
    });
    assert.deepEqual(none.details.paths, []);
    assert.equal(none.content.length, 1);
    assert.match(none.content[0]?.text ?? '', /already loaded/);

    const forced = executeGuidelines('src/app.ts', {
      readDocument: read,
      force: true,
      loadedPaths: new Set([GUIDELINE_SKILL_PATH, typescriptGuide.path]),
    });
    assert.deepEqual(forced.details.paths, [
      GUIDELINE_SKILL_PATH,
      typescriptGuide.path,
    ]);

    const empty = executeGuidelines([], { readDocument: read });
    assert.deepEqual(empty.details.paths, [GUIDELINE_SKILL_PATH]);
  });

  it('rejects empty guideline documents', () => {
    assert.throws(
      () =>
        executeGuidelines('src/app.ts', {
          readDocument: () => '   \n ',
        }),
      new RegExp(`Empty guidelines document: ${GUIDELINE_SKILL_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
    );
    assert.throws(
      () =>
        executeGuidelines('src/app.ts', {
          readDocument: (path) =>
            path === GUIDELINE_SKILL_PATH ? 'skill' : ' ',
        }),
      /Empty guidelines document/,
    );
  });

  it('appends local project and language guidelines when present', () => {
    const read = (path: string): string => documents().get(path) ?? '';
    const seen: string[] = [];
    const local = (path: string): string | undefined => {
      seen.push(path);
      if (path === '.opencode/sideroom/guidelines.md') {
        return '   ';
      }
      if (path === '.pi/sideroom/guidelines.md') {
        return '  local project guide  ';
      }
      if (path === '.opencode/sideroom/languages/typescript.md') {
        return 'local ts guide';
      }
      return undefined;
    };
    const result = executeGuidelines('src/app.ts', {
      readDocument: read,
      readLocalDocument: local,
    });
    assert.deepEqual(result.content.map((part) => part.text), [
      'skill document',
      'typescript document',
      '## Project guidelines\n\nlocal project guide',
      '## Project typescript guidelines\n\nlocal ts guide',
    ]);
    assert.ok(seen.includes('.opencode/sideroom/guidelines.md'));
    assert.ok(seen.includes('.pi/sideroom/guidelines.md'));

    const trustedOff = executeGuidelines('src/app.ts', {
      readDocument: read,
      readLocalDocument: () => 'local should not load',
      trustedProject: false,
    });
    assert.equal(trustedOff.content.length, 2);

    const absent = executeGuidelines('src/app.ts', {
      readDocument: read,
      readLocalDocument: () => undefined,
    });
    assert.equal(absent.content.length, 2);
  });

  it('reads local project files from disk and skips blank or missing ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'sideroom-execute-guidelines-'));
    try {
      mkdirSync(join(root, '.opencode', 'sideroom'), { recursive: true });
      writeFileSync(
        join(root, '.opencode', 'sideroom', 'guidelines.md'),
        '  Disk project rule  \n',
      );
      mkdirSync(join(root, '.pi', 'sideroom', 'languages'), {
        recursive: true,
      });
      writeFileSync(
        join(root, '.pi', 'sideroom', 'languages', 'typescript.md'),
        'Disk ts rule\n',
      );
      const result = executeGuidelines('src/app.ts', {
        cwd: root,
        readDocument: (path) => documents().get(path) ?? '',
      });
      assert.deepEqual(result.content.map((part) => part.text), [
        'skill document',
        'typescript document',
        '## Project guidelines\n\nDisk project rule',
        '## Project typescript guidelines\n\nDisk ts rule',
      ]);

      const emptyRoot = mkdtempSync(join(tmpdir(), 'sideroom-execute-empty-'));
      try {
        const none = executeGuidelines('src/app.ts', {
          cwd: emptyRoot,
          readDocument: (path) => documents().get(path) ?? '',
        });
        assert.equal(none.content.length, 2);
      } finally {
        rmSync(emptyRoot, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses packaged documents by default', () => {
    const result = executeGuidelines([]);
    assert.deepEqual(result.details.paths, [GUIDELINE_SKILL_PATH]);
    assert.match(result.content[0]?.text ?? '', /Sideroom guidelines|sideroom_guidelines/i);
  });
});
