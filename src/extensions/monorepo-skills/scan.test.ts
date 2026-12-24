import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { findMonorepoSkillFiles } from './scan.ts';

function withTempDir(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-monorepo-scan-'));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeFile(root: string, relativePath: string, body = 'body'): void {
  const file = join(root, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

function relativeFiles(root: string, files: readonly string[]): string[] {
  return files.map((file) => relative(root, file).split('\\').join('/'));
}

describe('monorepo skill scanning', () => {
  it('finds skills across containers and depths while skipping traversal dirs', () => {
    withTempDir((root) => {
      writeFile(root, '.opencode/skills/root-level/SKILL.md');
      writeFile(root, 'packages/api/.opencode/skills/root-skill/SKILL.md');
      writeFile(root, 'packages/api/.agents/skills/group/loose.md');
      writeFile(root, 'packages/api/.agents/skills/group/nested/deep.md');
      writeFile(root, 'packages/api/.agents/skills/ignored-at-root.md');
      writeFile(root, 'packages/api/.agents/skills/readme.txt');
      writeFile(root, 'packages/api/.pi/skills/group/SKILL.md');
      writeFile(root, 'packages/api/.pi/skills/group/extra.md');
      writeFile(root, 'apps/web/.pi/skills/web/SKILL.md');
      writeFile(root, 'a/b/c/.opencode/skills/deep-skill/SKILL.md');
      writeFile(root, 'a/b/c/d/.opencode/skills/too-deep/SKILL.md');
      writeFile(root, 'node_modules/pkg/.opencode/skills/hidden-a/SKILL.md');
      writeFile(root, '.hidden/pkg/.opencode/skills/hidden-b/SKILL.md');
      writeFile(root, 'packages/api/.opencode/skills/.hidden/SKILL.md');
      writeFile(root, 'packages/api/.opencode/skills/node_modules/SKILL.md');

      const files = relativeFiles(root, findMonorepoSkillFiles(root));
      assert.deepEqual(files, [
        'a/b/c/.opencode/skills/deep-skill/SKILL.md',
        'apps/web/.pi/skills/web/SKILL.md',
        'packages/api/.opencode/skills/root-skill/SKILL.md',
        'packages/api/.agents/skills/group/loose.md',
        'packages/api/.agents/skills/group/nested/deep.md',
        'packages/api/.pi/skills/group/SKILL.md',
      ]);
    });
  });

  it('applies root and nested ignore files with negation and escaping', () => {
    withTempDir((root) => {
      writeFile(root, '.gitignore', [
        '# root comment',
        '',
        '*-dir/',
        '!keep-dir/',
        '/rooted-dir/',
        '\\#hash-dir/',
        '\\!literal-dir/',
      ].join('\n'));
      writeFile(root, '.ignore', '# ignore comment\ndotignored/\n');
      writeFile(root, '.fdignore', '  # fd comment\nfdignored/\n');

      writeFile(root, 'drop-dir/.opencode/skills/a/SKILL.md');
      writeFile(root, 'keep-dir/.opencode/skills/b/SKILL.md');
      writeFile(root, 'rooted-dir/.opencode/skills/c/SKILL.md');
      writeFile(root, 'scope/rooted-dir/.opencode/skills/d/SKILL.md');
      writeFile(root, '#hash-dir/.opencode/skills/e/SKILL.md');
      writeFile(root, 'literal-dir/.opencode/skills/f/SKILL.md');
      writeFile(root, 'dotignored/.opencode/skills/g/SKILL.md');
      writeFile(root, 'fdignored/.opencode/skills/h/SKILL.md');

      writeFile(root, 'nested/.gitignore', [
        '# nested comment',
        '',
        'skip-*/',
        '!skip-two/',
      ].join('\n'));
      writeFile(root, 'nested/skip-one/.opencode/skills/i/SKILL.md');
      writeFile(root, 'nested/skip-two/.opencode/skills/j/SKILL.md');
      writeFile(root, 'nested/plain/.opencode/skills/k/SKILL.md');

      const files = relativeFiles(root, findMonorepoSkillFiles(root));
      assert.deepEqual(files, [
        'keep-dir/.opencode/skills/b/SKILL.md',
        'literal-dir/.opencode/skills/f/SKILL.md',
        'nested/plain/.opencode/skills/k/SKILL.md',
        'nested/skip-two/.opencode/skills/j/SKILL.md',
      ]);
    });
  });

  it('honors skill-level ignore files, ignores loose root markdown, and stops at declared skills', () => {
    withTempDir((root) => {
      writeFile(root, 'one/.opencode/skills/.gitignore', [
        '# skills ignore',
        'ignored.md',
        'ignored-dir/',
      ].join('\n'));
      writeFile(root, 'one/.opencode/skills/root-loose.md');
      writeFile(root, 'one/.opencode/skills/group/.gitignore', [
        'skip.md',
        'skip-dir/',
      ].join('\n'));
      writeFile(root, 'one/.opencode/skills/group/ignored.md');
      writeFile(root, 'one/.opencode/skills/group/ok.md');
      writeFile(root, 'one/.opencode/skills/group/skip.md');
      writeFile(root, 'one/.opencode/skills/group/skip-dir/inside.md');
      writeFile(root, 'one/.opencode/skills/group/.hidden.md');
      writeFile(root, 'one/.opencode/skills/group/node_modules/pkg/skill.md');
      writeFile(root, 'one/.opencode/skills/group/note.txt');
      writeFile(root, 'one/.opencode/skills/group/nested/SKILL.md');
      writeFile(root, 'one/.opencode/skills/ignored-dir/hidden.md');
      writeFile(root, 'one/.opencode/skills/node_modules/x.md');

      writeFile(root, 'two/.agents/skills/.gitignore', 'SKILL.md\n');
      writeFile(root, 'two/.agents/skills/SKILL.md');
      writeFile(root, 'two/.agents/skills/fallback/loose.md');

      writeFile(root, 'three/.pi/skills/SKILL.md');
      writeFile(root, 'three/.pi/skills/loose.md');
      writeFile(root, 'three/.pi/skills/group/extra.md');
      writeFile(root, 'three/.pi/skills/nested/SKILL.md');

      const files = relativeFiles(root, findMonorepoSkillFiles(root));
      assert.deepEqual(files, [
        'one/.opencode/skills/group/nested/SKILL.md',
        'one/.opencode/skills/group/ok.md',
        'three/.pi/skills/SKILL.md',
        'two/.agents/skills/fallback/loose.md',
      ]);
    });
  });

  it('skips non-directory container paths and broken symlinks', () => {
    withTempDir((root) => {
      writeFile(root, 'plain/.opencode/skills/SKILL.md');
      writeFile(root, 'plain/.opencode/skills/notes/file.txt');
      const outside = mkdtempSync(join(tmpdir(), 'sideroom-monorepo-outside-'));
      try {
        writeFile(outside, 'ext/SKILL.md');
        writeFile(root, 'linked/.opencode/skills/.gitignore', 'link.md\n');
        mkdirSync(join(root, 'linked/.opencode/skills'), { recursive: true });
        symlinkSync(
          join(outside, 'ext/SKILL.md'),
          join(root, 'linked/.opencode/skills/real.md'),
        );
        symlinkSync(
          join(outside, 'missing'),
          join(root, 'linked/.opencode/skills/broken.md'),
        );
        writeFile(root, 'linked/.opencode/skills/keep.md');
        writeFile(root, 'linked/.agents/skills/real/SKILL.md');
        writeFile(root, 'linked/.pi/skills/real.md');
        writeFile(root, 'not-dir/.opencode/skills', 'not a directory');
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
      const files = relativeFiles(root, findMonorepoSkillFiles(root));
      assert.deepEqual(files, [
        'linked/.agents/skills/real/SKILL.md',
        'plain/.opencode/skills/SKILL.md',
      ]);
    });
  });
});
