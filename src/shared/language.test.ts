import assert from 'node:assert/strict';
import test from 'node:test';
import { LANGUAGE, languageForPath } from './language.ts';

test('maps every supported source extension to its language', () => {
  assert.equal(languageForPath('src/app.ts'), LANGUAGE.typescript);
  assert.equal(languageForPath('src/app.tsx'), LANGUAGE.typescript);
  assert.equal(languageForPath('src/app.mts'), LANGUAGE.typescript);
  assert.equal(languageForPath('src/app.cts'), LANGUAGE.typescript);
  assert.equal(languageForPath('src/app.js'), LANGUAGE.javascript);
  assert.equal(languageForPath('src/app.jsx'), LANGUAGE.javascript);
  assert.equal(languageForPath('src/app.mjs'), LANGUAGE.javascript);
  assert.equal(languageForPath('src/app.cjs'), LANGUAGE.javascript);
  assert.equal(languageForPath('cmd/main.go'), LANGUAGE.go);
  assert.equal(languageForPath('src/Main.java'), LANGUAGE.java);
  assert.equal(languageForPath('src/Handler.php'), LANGUAGE.php);
  assert.equal(languageForPath('src/app.py'), LANGUAGE.python);
  assert.equal(languageForPath('src/app.pyi'), LANGUAGE.python);
  assert.equal(languageForPath('src/lib.rs'), LANGUAGE.rust);
});

test('reads the extension from the file name, not the directory', () => {
  assert.equal(languageForPath('src.ts/app.rb'), LANGUAGE.generic);
  assert.equal(languageForPath('python/app.rb'), LANGUAGE.generic);
});

test('lowercases and normalizes separators before matching', () => {
  assert.equal(languageForPath('SRC\\APP.TS'), LANGUAGE.typescript);
  assert.equal(languageForPath('src\\App.PY'), LANGUAGE.python);
});

test('returns generic for files no language claims', () => {
  assert.equal(languageForPath('README.md'), LANGUAGE.generic);
  assert.equal(languageForPath('.changeset/config.json'), LANGUAGE.generic);
  assert.equal(languageForPath('src/app'), LANGUAGE.generic);
  assert.equal(languageForPath(''), LANGUAGE.generic);
});
