import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hasTestSetup } from './test-setup.ts';

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'sideroom-test-setup-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('detects package.json test scripts and handles BOM or invalid JSON safely', () => {
  withTempDir((dir) => {
    assert.equal(hasTestSetup(dir), false);

    writeFileSync(join(dir, 'package.json'), '{"scripts":{"lint":"eslint"}}');
    assert.equal(hasTestSetup(dir), false);

    writeFileSync(
      join(dir, 'package.json'),
      '\uFEFF{"scripts":{"test":"node --test"}}',
    );
    assert.equal(hasTestSetup(dir), true);

    writeFileSync(join(dir, 'package.json'), '{broken');
    assert.equal(hasTestSetup(dir), false);
  });
});

test('detects Python, Go, Rust, Composer, Maven, and Gradle test setups', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['pyproject.toml', '[project]\nname = "app"\n'],
    ['setup.py', ''],
    ['pytest.ini', '[pytest]\n'],
    ['go.mod', 'module example.com/app\n'],
    ['Cargo.toml', '[package]\nname = "app"\n'],
    ['composer.json', '{"scripts":{"test":["phpunit"]}}'],
    ['pom.xml', '<project/>'],
    ['build.gradle', ''],
    ['build.gradle.kts', ''],
  ];
  for (const [file, content] of cases) {
    withTempDir((dir) => {
      writeFileSync(join(dir, file), content);
      assert.equal(hasTestSetup(dir), true, file);
    });
  }

  withTempDir((dir) => {
    writeFileSync(join(dir, 'composer.json'), '{"scripts":{"lint":"phpcs"}}');
    assert.equal(hasTestSetup(dir), false);
  });
});

test('ignores malformed script metadata and accepts string or array composer tests', () => {
  const invalidPackageFiles = [
    'null',
    '[]',
    '{"scripts":null}',
    '{"scripts":{"test":1}}',
    '{"scripts":{"test":["node"]}}',
    '{"name":"no-scripts"}',
    '[]',
  ];
  for (const content of invalidPackageFiles) {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'package.json'), content);
      assert.equal(hasTestSetup(dir), false, content);
    });
  }
  for (const content of [
    '{"scripts":{"test":"phpunit"}}',
    '{"scripts":{"test":["phpunit"]}}',
  ]) {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'composer.json'), content);
      assert.equal(hasTestSetup(dir), true, content);
    });
  }
  for (const content of [
    '{"scripts":null}',
    '{"scripts":{"test":1}}',
    '{broken',
    '[]',
  ]) {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'composer.json'), content);
      assert.equal(hasTestSetup(dir), false, content);
    });
  }
  withTempDir((dir) => {
    writeFileSync(join(dir, 'package.json'), '{"scripts":{"test":"node --test"}}');
    writeFileSync(join(dir, 'composer.json'), '[]');
    assert.equal(hasTestSetup(dir), true);
  });
});
