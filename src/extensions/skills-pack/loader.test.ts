import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadSkillsFromDirectory, parseSkillFile } from './loader.ts';

function withTempDir(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-skills-'));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeSkill(
  root: string,
  folder: string,
  content: string,
  fileName = 'SKILL.md',
): string {
  const directory = join(root, folder);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, fileName);
  writeFileSync(file, content);
  return file;
}

describe('skills-pack loader', () => {
  it('parses name, trimmed description, disabled autoinvoke, and body-only content', () => {
    withTempDir((root) => {
      const file = writeSkill(
        root,
        'alpha',
        [
          '---',
          'name: "  Custom Name  "',
          "description: '  A useful skill  '",
          'disable-model-invocation: true',
          '---',
          '',
          '  # Body  ',
          'Second line',
          '',
        ].join('\r\n'),
      );
      const skill = parseSkillFile(file);
      assert.deepEqual(skill, {
        id: 'alpha',
        name: 'Custom Name',
        description: 'A useful skill',
        autoinvoke: false,
        path: file,
        content: '# Body  \r\nSecond line',
      });
    });
  });

  it('uses the folder when name is blank and the file stem for non-SKILL files', () => {
    withTempDir((root) => {
      const fallback = writeSkill(
        root,
        'fallback-skill',
        ['---', 'name: "   "', 'description:', '---', 'Body'].join('\n'),
      );
      assert.deepEqual(parseSkillFile(fallback), {
        id: 'fallback-skill',
        name: 'fallback-skill',
        description: undefined,
        autoinvoke: true,
        path: fallback,
        content: 'Body',
      });

      const named = writeSkill(
        root,
        'other-folder',
        ['---', 'name: Named', 'description: Text', '---', 'Body'].join('\n'),
        'custom.md',
      );
      assert.equal(parseSkillFile(named)?.id, 'custom');
      assert.equal(parseSkillFile(named)?.name, 'Named');
    });
  });

  it('returns undefined for missing files, missing frontmatter, and blank bodies', () => {
    withTempDir((root) => {
      assert.equal(parseSkillFile(join(root, 'missing.md')), undefined);
      const noFrontmatter = writeSkill(root, 'plain', 'Just text');
      assert.equal(parseSkillFile(noFrontmatter), undefined);
      const blankBody = writeSkill(
        root,
        'blank',
        ['---', 'name: Blank', '---', '   ', ''].join('\n'),
      );
      assert.equal(parseSkillFile(blankBody), undefined);
    });
  });

  it('parses booleans, quoted scalars, escapes, and nested metadata', () => {
    withTempDir((root) => {
      const file = writeSkill(
        root,
        'meta',
        [
          '---',
          'flag-true: true',
          'flag-false: false',
          'double: "quote \\" and slash \\\\"',
          "single: 'it''s fine'",
          'plain: value',
          'disable-model-invocation: false',
          'nested:',
          '',
          '  author: RMRdeveloper',
          '  enabled: true',
          '  quoted: "  spaced  "',
          'invalid line without colon',
          'after: ok',
          '---',
          'Body',
        ].join('\n'),
      );
      const skill = parseSkillFile(file);
      assert.ok(skill !== undefined);
      assert.equal(skill.id, 'meta');
      assert.equal(skill.name, 'meta');
      assert.equal(skill.description, undefined);
      assert.equal(skill.autoinvoke, true);

      const doubleQuoted = parseSkillFile(
        writeSkill(
          root,
          'double-quoted',
          [
            '---',
            'name: "quoted name"',
            'description: "quote \\" and slash \\\\"',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(doubleQuoted?.name, 'quoted name');
      assert.equal(doubleQuoted?.description, 'quote " and slash \\');

      const singleQuoted = parseSkillFile(
        writeSkill(
          root,
          'single-quoted',
          ['---', "name: 'it''s fine'", '---', 'Body'].join('\n'),
        ),
      );
      assert.equal(singleQuoted?.name, "it's fine");

      const quotedBool = parseSkillFile(
        writeSkill(
          root,
          'quoted-bool',
          [
            '---',
            'name: Q',
            'disable-model-invocation: "true"',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(quotedBool?.autoinvoke, true);
    });
  });

  it('reads folded and literal block scalars with chomping variants', () => {
    withTempDir((root) => {
      const folded = parseSkillFile(
        writeSkill(
          root,
          'folded',
          [
            '---',
            'name: Folded',
            'description: >',
            '  first line',
            '  second line',
            '',
            '  third line',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(folded?.description, 'first line second line third line');

      const foldedStrip = parseSkillFile(
        writeSkill(
          root,
          'folded-strip',
          [
            '---',
            'name: Folded Strip',
            'description: >-',
            '  a',
            '  b',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(foldedStrip?.description, 'a b');

      const literal = parseSkillFile(
        writeSkill(
          root,
          'literal',
          [
            '---',
            'name: Literal',
            'description: |',
            '    indented one',
            '      indented two',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(literal?.description, 'indented one\n  indented two');

      const literalTrimmed = parseSkillFile(
        writeSkill(
          root,
          'literal-trimmed',
          [
            '---',
            'name: Literal Trimmed',
            'description: |-',
            '  keep',
            '  trimmed',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(literalTrimmed?.description, 'keep\ntrimmed');
    });
  });

  it('ignores malformed top-level lines and handles empty frontmatter keys', () => {
    withTempDir((root) => {
      const file = writeSkill(
        root,
        'malformed',
        [
          '---',
          'no colon here',
          'name: Valid',
          ':missing-key',
          'nested:',
          '  child: x',
          'not nested: y',
          '---',
          'Body',
        ].join('\n'),
      );
      const skill = parseSkillFile(file);
      assert.ok(skill !== undefined);
      assert.equal(skill.name, 'Valid');
      assert.equal(skill.content, 'Body');
    });
  });

  it('loads only valid skill directories in sorted order', () => {
    withTempDir((root) => {
      writeFileSync(join(root, 'README.md'), 'not a directory');
      mkdirSync(join(root, 'empty-dir'));
      writeSkill(
        root,
        'zeta',
        ['---', 'name: Zeta', '---', 'Z body'].join('\n'),
      );
      writeSkill(
        root,
        'alpha',
        ['---', 'name: Alpha', '---', 'A body'].join('\n'),
      );
      writeSkill(root, 'invalid', 'No frontmatter');
      writeSkill(
        root,
        'middle',
        ['---', 'name: Middle', '---', 'M body'].join('\n'),
      );

      const skills = loadSkillsFromDirectory(root);
      assert.deepEqual(
        skills.map((skill) => [skill.id, skill.name, skill.content]),
        [
          ['alpha', 'Alpha', 'A body'],
          ['middle', 'Middle', 'M body'],
          ['zeta', 'Zeta', 'Z body'],
        ],
      );

      assert.deepEqual(loadSkillsFromDirectory(join(root, 'missing')), []);
    });
  });

  it('rejects leading content, whitespace descriptions, and fixed markdown names', () => {
    withTempDir((root) => {
      assert.equal(
        parseSkillFile(writeSkill(root, 'leading', 'intro\n---\nname: Wrong\n---\nBody')),
        undefined,
      );
      const blankDescription = parseSkillFile(
        writeSkill(
          root,
          'blank-description',
          ['---', 'name: Blank Description', 'description: "   "', '---', 'Body'].join('\n'),
        ),
      );
      assert.equal(blankDescription?.description, undefined);
      const namedFile = writeSkill(
        root,
        'named-folder',
        ['---', 'name: Named File', '---', 'Body'].join('\n'),
        'named.md.bak',
      );
      assert.equal(parseSkillFile(namedFile)?.id, 'named.md.bak');
    });
  });

  it('treats block markers with extra text as scalars and resumes after blocks', () => {
    withTempDir((root) => {
      const prefixJunk = parseSkillFile(
        writeSkill(
          root,
          'prefix-junk',
          [
            '---',
            'name: Prefix Junk',
            'description: >junk',
            '  ignored child',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(prefixJunk?.description, '>junk');
      const suffixJunk = parseSkillFile(
        writeSkill(
          root,
          'suffix-junk',
          [
            '---',
            'name: Suffix Junk',
            'description: abc>',
            '  ignored child',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(suffixJunk?.description, 'abc>');
      const followed = parseSkillFile(
        writeSkill(
          root,
          'block-followed',
          [
            '---',
            'description: |-',
            '  line one',
            '  line two',
            '',
            'name: After Block',
            '---',
            'Body',
          ].join('\n'),
        ),
      );
      assert.equal(followed?.name, 'After Block');
      assert.equal(followed?.description, 'line one\nline two');
    });
  });
});
