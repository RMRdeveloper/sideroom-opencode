import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isCodePath, isSourcePath, isTestPath } from './source-path.ts';

describe('source path classification', () => {
  it('recognizes test directories and test file naming conventions', () => {
    for (const path of [
      'tests/a.ts',
      'test/a.ts',
      'src/__tests__/a.ts',
      'src/tests/a.ts',
      'src/spec/a.ts',
      'src/specs/a.ts',
      'test_foo.py',
      'src/test_foo.py',
      'foo_test.py',
      'src/foo.test.ts',
      'src/foo.spec.js',
      'src/foo_spec.rb',
      'src/UserTest.java',
      'src/UserTests.java',
      'src\\tests\\a.ts',
      'foo.test.md',
    ]) {
      assert.equal(isTestPath(path), true, path);
    }
    for (const path of [
      'src/contest/a.ts',
      'src/testing/a.ts',
      'src/__test__/a.ts',
      'src/test.ts',
      'src/fooTest.ts',
      'src/test_foo.ts',
      'mytest_foo.py',
      'mytest.py',
      'foo.test',
      'spec.md',
      'src/foo-test.ts',
      'src/foo_test',
      'tests.ts',
    ]) {
      assert.equal(isTestPath(path), false, path);
    }
  });

  it('recognizes source extensions and composes code paths', () => {
    for (const path of [
      'src/a.ts',
      'src/a.tsx',
      'src/a.mts',
      'src/a.cts',
      'src/a.js',
      'src/a.jsx',
      'src/a.mjs',
      'src/a.cjs',
      'cmd/main.go',
      'src/App.java',
      'src/index.php',
      'src/app.py',
      'src/app.pyi',
      'src/lib.rs',
      'src\\a.ts',
      'src/A.TS',
      '.ts',
    ]) {
      assert.equal(isSourcePath(path), true, path);
      assert.equal(isCodePath(path), true, path);
    }
    for (const path of [
      'README.md',
      'package.json',
      'config.yaml',
      'src/a.txt',
      'src/a.ts.bak',
      'Makefile',
      'src/a',
    ]) {
      assert.equal(isSourcePath(path), false, path);
      assert.equal(isCodePath(path), false, path);
    }
    assert.equal(isCodePath('src/tests/readme.md'), true);
    assert.equal(isCodePath('src/a.ts'), true);
    assert.equal(isCodePath('docs/readme.md'), false);
  });
});
