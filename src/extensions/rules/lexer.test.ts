import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LANGUAGE } from '../../shared/language.ts';
import { maskNonCode } from './lexer.ts';

describe('rules lexer', () => {
  it('leaves plain code untouched and masks strings and template literals', () => {
    assert.equal(
      maskNonCode('const a = 1;', LANGUAGE.typescript),
      'const a = 1;',
    );
    assert.equal(
      maskNonCode(
        "const a = 'x'; const b = \"y\"; const c = `z`;",
        LANGUAGE.typescript,
      ),
      'const a =    ; const b =    ; const c =    ;',
    );
    assert.equal(
      maskNonCode('const a = `line1\nline2`;\nconst b = 2;', LANGUAGE.typescript),
      'const a =       \n      ;\nconst b = 2;',
    );
    assert.equal(
      maskNonCode("const s = 'it\\'s'; const t = 'a\\\\';", LANGUAGE.typescript),
      'const s =        ; const t =      ;',
    );
    assert.equal(
      maskNonCode("const a = 'x\\", LANGUAGE.typescript),
      'const a =    ',
    );
    assert.equal(
      maskNonCode("const s = 'a\\\nb';", LANGUAGE.typescript),
      'const s =    \n  ;',
    );
  });

  it('ends single-line strings at newlines but keeps code after them', () => {
    assert.equal(
      maskNonCode(
        "const a = 'unterminated\nconst b = 1;",
        LANGUAGE.typescript,
      ),
      'const a =              \nconst b = 1;',
    );
    assert.equal(
      maskNonCode("const url = 'http://x'; const y = 1;", LANGUAGE.typescript),
      'const url =           ; const y = 1;',
    );
    assert.equal(
      maskNonCode('const a = `line1\nline2`;', LANGUAGE.javascript),
      'const a =       \n      ;',
    );
  });

  it('recognizes Python triple-quoted strings on a single line', () => {
    assert.equal(
      maskNonCode('x = """a"b"""\ny = 1', LANGUAGE.python),
      'x =          \ny = 1',
    );
    assert.equal(
      maskNonCode("x = '''a'b'''\ny = 2", LANGUAGE.python),
      'x =          \ny = 2',
    );
    assert.equal(
      maskNonCode('x = """a"b"""\ny = 1', LANGUAGE.typescript),
      'x =      b   \ny = 1',
    );
    assert.equal(
      maskNonCode('x = """hello\nworld"""\ny = 1', LANGUAGE.python),
      'x =         \nworld   \ny = 1',
    );
  });

  it('masks and preserves line and hash comments by language and option', () => {
    assert.equal(
      maskNonCode('const a = 1; // note\nconst b = 2;', LANGUAGE.typescript),
      'const a = 1;        \nconst b = 2;',
    );
    assert.equal(
      maskNonCode('const a = 1; // note\nconst b = 2;', LANGUAGE.typescript, {
        keepComments: true,
      }),
      'const a = 1; // note\nconst b = 2;',
    );
    assert.equal(
      maskNonCode("const a = 'x'; // note", LANGUAGE.typescript, {
        keepComments: true,
      }),
      'const a =    ; // note',
    );
    assert.equal(
      maskNonCode("const url = 'http://x'; // note", LANGUAGE.typescript, {
        keepComments: true,
      }),
      'const url =           ; // note',
    );
    assert.equal(
      maskNonCode('a // note\r\nb', LANGUAGE.typescript),
      'a        \r\nb',
    );
    assert.equal(
      maskNonCode('x = 1 # note\ny = 2', LANGUAGE.python),
      'x = 1       \ny = 2',
    );
    assert.equal(
      maskNonCode('x = 1 # note\ny = 2', LANGUAGE.python, {
        keepComments: true,
      }),
      'x = 1 # note\ny = 2',
    );
    assert.equal(
      maskNonCode('<?php $x = 1; # note\necho $x;', LANGUAGE.php),
      '<?php $x = 1;       \necho $x;',
    );
    assert.equal(
      maskNonCode('const x = 1; # note', LANGUAGE.typescript),
      'const x = 1; # note',
    );
  });

  it('masks and preserves block comments including unclosed blocks', () => {
    assert.equal(
      maskNonCode(
        'const a = 1; /* note\nmore */ const b = 2;',
        LANGUAGE.typescript,
      ),
      'const a = 1;        \n        const b = 2;',
    );
    assert.equal(
      maskNonCode(
        'const a = 1; /* note\nmore */ const b = 2;',
        LANGUAGE.typescript,
        { keepComments: true },
      ),
      'const a = 1; /* note\nmore */ const b = 2;',
    );
    assert.equal(
      maskNonCode('const a = 1; /* note\nmore', LANGUAGE.typescript),
      'const a = 1;        \n    ',
    );
    assert.equal(
      maskNonCode('const a = 1; /* note\nmore', LANGUAGE.typescript, {
        keepComments: true,
      }),
      'const a = 1; /* note\nmore',
    );
    assert.equal(
      maskNonCode('a /* // still block */ code', LANGUAGE.typescript),
      'a                      code',
    );
    assert.equal(
      maskNonCode('a /* // still block */ code', LANGUAGE.typescript, {
        keepComments: true,
      }),
      'a /* // still block */ code',
    );
    assert.equal(
      maskNonCode("const a = 'x'; /* 'y' */ const b = 'z';", LANGUAGE.typescript),
      'const a =    ;           const b =    ;',
    );
    assert.equal(
      maskNonCode("const a = 'x'; /* 'y' */ const b = 'z';", LANGUAGE.typescript, {
        keepComments: true,
      }),
      "const a =    ; /* 'y' */ const b =    ;",
    );
  });

  it('handles empty sources and empty options', () => {
    assert.equal(maskNonCode('', LANGUAGE.typescript), '');
    assert.equal(maskNonCode("a 'b'", LANGUAGE.typescript, {}), 'a    ');
    assert.equal(
      maskNonCode("a 'b'", LANGUAGE.typescript, { keepComments: false }),
      'a    ',
    );
  });
});
