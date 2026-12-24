import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PathAlias } from './aliases.ts';
import {
  collectModuleImports,
  importProbePaths,
  importsTarget,
} from './imports.ts';

describe('jev module imports', () => {
  it('collects relative TypeScript and JavaScript imports with all syntaxes', () => {
    const names = collectModuleImports({
      path: 'src/main.ts',
      body: [
        "// import './comment';",
        "/* import './block'; */",
        "import { a } from './lib/a.ts';",
        "import type { B } from '../shared/b';",
        "export * from './all';",
        "import './side-effect';",
        "const c = require('./commonjs.js');",
        "let d = require('./index.js');",
        "const ignored = require('external-package');",
      ].join('\n'),
    });
    assert.deepEqual([...names].sort(), [
      'shared/b',
      'src',
      'src/all',
      'src/commonjs',
      'src/lib/a',
      'src/side-effect',
    ]);
  });

  it('resolves exact and wildcard path aliases against templates', () => {
    const aliases: readonly PathAlias[] = [
      {
        prefix: '@app/',
        suffix: '',
        wildcard: true,
        targets: ['src/app/*', 'fallback/app/*'],
      },
      {
        prefix: '@lib',
        suffix: '',
        wildcard: false,
        targets: ['src/lib/index.ts'],
      },
      {
        prefix: 'pkg/',
        suffix: '/entry',
        wildcard: true,
        targets: ['packages/*/src'],
      },
      {
        prefix: 'missing/',
        suffix: '.js',
        wildcard: true,
        targets: ['generated/*'],
      },
    ];
    const names = collectModuleImports({
      path: 'src/main.ts',
      body: [
        "import { feature } from '@app/feature';",
        "export { thing } from '@lib';",
        "const entry = require('pkg/orders/entry');",
        "import { nope } from '@app';",
        "import { miss } from 'missing/file.ts';",
        "import { off } from 'missing/file.js';",
        "const unknown = require('external');",
      ].join('\n'),
      aliases,
    });
    assert.deepEqual([...names].sort(), [
      'fallback/app/feature',
      'generated/file',
      'packages/orders/src',
      'src/app/feature',
      'src/lib',
    ]);
  });

  it('collects Python relative imports at several depths', () => {
    const names = collectModuleImports({
      path: 'src/pkg/main.py',
      body: [
        'import os',
        'from .helper import value',
        'from ..shared.util import helper',
        'from .models.index import Model',
        'from ...root import value',
        'from os.path import join',
        'value = "from .fake import nope"',
      ].join('\n'),
    });
    assert.deepEqual([...names].sort(), [
      'root',
      'src/pkg/helper',
      'src/pkg/models',
      'src/shared/util',
    ]);

    const rootFile = collectModuleImports({
      path: 'main.py',
      body: 'from .helper import value',
    });
    assert.deepEqual([...rootFile], ['helper']);
  });

  it('collects Rust crate, module, and relative imports', () => {
    const names = collectModuleImports({
      path: 'src/domain/main.rs',
      body: [
        'use crate::domain::order;',
        'pub use crate::domain::customer::{Customer};',
        'mod local;',
        'use local::helper;',
        'use std::fs;',
        'let text = "use crate::fake;";',
      ].join('\n'),
    });
    assert.deepEqual([...names].sort(), [
      'src/domain/customer/',
      'src/domain/local',
      'src/domain/local/helper',
      'src/domain/order',
      'src/domain/std/fs',
    ]);

    const nested = collectModuleImports({
      path: 'packages/app/src/main.rs',
      body: 'use crate::lib::util;',
    });
    assert.deepEqual([...nested], ['packages/app/src/lib/util']);

    const library = collectModuleImports({
      path: 'lib/foo.rs',
      body: 'use crate::thing;',
    });
    assert.deepEqual([...library], ['lib/thing']);
  });

  it('collects PHP includes, Java imports, and Go import blocks', () => {
    const php = collectModuleImports({
      path: 'app/index.php',
      body: [
        "require 'partial.php';",
        "include_once('ignored.php');",
        "require_once __DIR__ . '/config.php';",
        "include '/tmp/shared.php';",
        "// require 'commented.php';",
      ].join('\n'),
    });
    assert.deepEqual([...php].sort(), [
      'app/config',
      'app/tmp/shared',
    ]);

    const java = collectModuleImports({
      path: 'src/main/java/App.java',
      body: [
        'import java.util.List;',
        'import static java.lang.Math.max;',
        '// import java.util.Ignored;',
      ].join('\n'),
    });
    assert.deepEqual([...java].sort(), [
      'java/lang/Math/max',
      'java/util/List',
    ]);

    const go = collectModuleImports({
      path: 'cmd/main.go',
      body: [
        'import "fmt"',
        'import (',
        '  "example.com/project/pkg"',
        '  alias "other.example/internal/service"',
        ')',
        '// import "example.com/ignored"',
      ].join('\n'),
    });
    assert.deepEqual([...go].sort(), [
      'example.com/project/pkg',
      'fmt',
      'other.example/internal/service',
    ]);
  });

  it('matches module targets, Java suffixes, Go package suffixes, and index files', () => {
    assert.equal(importsTarget(new Set(['src/lib']), 'src/lib/index.ts'), true);
    assert.equal(importsTarget(new Set(['src/lib']), 'src/lib.ts'), true);
    assert.equal(importsTarget(new Set(['src/other']), 'src/lib.ts'), false);
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'src/java/util/List.java'),
      true,
    );
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'java/util/List.java'),
      true,
    );
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'x/java/util/List.java'),
      true,
    );
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'src/java/util/Other.java'),
      false,
    );
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'src/java/util/List.ts'),
      false,
    );
    assert.equal(
      importsTarget(
        new Set(['example.com/project/internal/service']),
        'src/internal/service/service.go',
      ),
      true,
    );
    assert.equal(
      importsTarget(
        new Set(['example.com/project/internal/service']),
        'internal/service/service.go',
      ),
      false,
    );
    assert.equal(importsTarget(new Set(['fmt']), 'src/fmt/fmt.go'), false);
    assert.equal(importsTarget(new Set(), 'src/a.ts'), false);
  });

  it('builds direct and index probe paths for extensionless and explicit names', () => {
    const direct = importProbePaths('src/utils');
    assert.equal(direct.length, 52);
    assert.equal(direct[0], 'src/utils.ts');
    assert.equal(direct[1], 'src/utils.tsx');
    assert.equal(direct[12], 'src/utils.java');
    assert.equal(direct[13], 'src/utils/index.ts');
    assert.equal(direct[14], 'src/utils/mod.ts');
    assert.equal(direct[15], 'src/utils/__init__.ts');
    assert.equal(direct.at(-1), 'src/utils/__init__.java');

    for (const extension of [
      '.ts',
      '.tsx',
      '.mts',
      '.cts',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.py',
      '.go',
      '.rs',
      '.php',
      '.java',
    ]) {
      assert.deepEqual(importProbePaths(`src/file${extension}`), [
        `src/file${extension}`,
      ]);
    }
  });

  it('returns no imports for unsupported languages and empty input', () => {
    assert.equal(collectModuleImports({ path: 'README.md', body: "import './a';" }).size, 0);
    assert.equal(collectModuleImports({ path: 'src/main.ts', body: '' }).size, 0);
    assert.equal(
      collectModuleImports({ path: 'src/main.ts', body: "import './a';" }).size,
      1,
    );
  });

  it('collects JavaScript imports and keeps language-specific patterns isolated', () => {
    const js = collectModuleImports({
      path: 'src/main.js',
      body: [
        "import { a } from './lib/a.ts';",
        "const c = require('./c');",
      ].join('\n'),
    });
    assert.deepEqual([...js].sort(), ['src/c', 'src/lib/a']);

    const crossLanguage = collectModuleImports({
      path: 'src/main.ts',
      body: [
        'from .helper import value',
        'use crate::thing;',
        "require 'partial.php';",
        'import java.util.List;',
        'import "fmt"',
      ].join('\n'),
    });
    assert.deepEqual([...crossLanguage], []);

    const pythonWithJs = collectModuleImports({
      path: 'src/main.py',
      body: [
        "import './js';",
        "const x = require('./req');",
        "import { a } from './esm';",
      ].join('\n'),
    });
    assert.deepEqual([...pythonWithJs], []);
  });

  it('handles whitespace and declaration variants for relative imports', () => {
    const names = collectModuleImports({
      path: 'src/main.ts',
      body: [
        "  import   { a, b }   from   './multi';",
        "export   *   from\t'./star';",
        "import  type   { B } from './typed';",
        '   import { C } from "./indented";',
        "import   './side';",
        "  import\t'./tab-side';",
        '   import "./indent-side";',
        "import'./nospace';",
        "import   './spaced';",
        "const   longName   =   require (   './req1'   );",
        "let value=require('./req2');",
        "var  item  =  require(  './req3'  );",
        "import defaultName from './default';",
        "import {\n  first,\n  second\n} from './multiline';",
        "const text = \"import x from './inside';\";",
        "const text2 = \"require('./inside2')\";",
        "const text3 = \"import './inside3';\";",
      ].join('\n'),
    });
    assert.deepEqual([...names].sort(), [
      'src/default',
      'src/indent-side',
      'src/indented',
      'src/multi',
      'src/multiline',
      'src/nospace',
      'src/req1',
      'src/req2',
      'src/req3',
      'src/side',
      'src/spaced',
      'src/star',
      'src/tab-side',
      'src/typed',
    ]);
  });

  it('handles whitespace and boundary variants for aliased imports', () => {
    const aliases: readonly PathAlias[] = [
      {
        prefix: 'pkg/',
        suffix: '',
        wildcard: true,
        targets: ['src/pkg/*'],
      },
      {
        prefix: '@exact',
        suffix: '',
        wildcard: false,
        targets: ['src/exact.ts'],
      },
      {
        prefix: 'literal',
        suffix: '',
        wildcard: false,
        targets: ['src/lit/*/mod.ts'],
      },
      {
        prefix: 'at/',
        suffix: '/x',
        wildcard: true,
        targets: ['src/at/*/thing.ts'],
      },
      {
        prefix: 'abc',
        suffix: 'c',
        wildcard: true,
        targets: ['src/edge/*.ts'],
      },
    ];
    const names = collectModuleImports({
      path: 'src/main.ts',
      body: [
        "  import   { a, b }   from   'pkg/one';",
        "export   *   from\t'pkg/two';",
        "import  type   { X } from 'pkg/typed';",
        '   import { Y } from "pkg/indented";',
        "import   'pkg/side';",
        "  import\t'pkg/tabside';",
        "const   longName   =   require (   'pkg/req1'   );",
        "let value=require('pkg/req2');",
        "import defaultName from 'pkg/default';",
        "import {\n  first,\n  second\n} from 'pkg/multiline';",
        "import { exact } from '@exact';",
        "import literal from 'literal';",
        "import { edge } from 'at//x';",
        "import { short } from 'abc';",
        "import { external } from 'external-package';",
        "const text = \"import x from 'pkg/inside';\";",
        "const text2 = \"require('pkg/inside2')\";",
        "const text3 = \"import 'pkg/inside3';\";",
      ].join('\n'),
      aliases,
    });
    assert.deepEqual([...names].sort(), [
      'src/at/thing',
      'src/exact',
      'src/lit/*/mod',
      'src/pkg/default',
      'src/pkg/indented',
      'src/pkg/multiline',
      'src/pkg/one',
      'src/pkg/req1',
      'src/pkg/req2',
      'src/pkg/side',
      'src/pkg/tabside',
      'src/pkg/two',
      'src/pkg/typed',
    ]);
  });

  it('handles whitespace variants in Python, Rust, PHP, Java, and Go imports', () => {
    const python = collectModuleImports({
      path: 'src/pkg/main.py',
      body: [
        '  from   .helper   import   value',
        'from\t..shared.util\timport\thelper',
        'const text = "from .fake import value";',
      ].join('\n'),
    });
    assert.deepEqual([...python].sort(), [
      'src/pkg/helper',
      'src/shared/util',
    ]);

    const rust = collectModuleImports({
      path: 'packages/app/src/domain/main.rs',
      body: [
        'use crate::lib::util;',
        '  use crate::indented;',
        'use   crate::spaced;',
        'use crate::thing ;',
        'use local::helper;',
        'mod sub;',
        'pub   use   crate::wide::{Thing};',
        'const text = "use crate::fake;";',
      ].join('\n'),
    });
    assert.deepEqual([...rust].sort(), [
      'packages/app/src/domain/local/helper',
      'packages/app/src/domain/sub',
      'packages/app/src/indented',
      'packages/app/src/lib/util',
      'packages/app/src/spaced',
      'packages/app/src/thing',
      'packages/app/src/wide/',
    ]);

    const rustWithoutSourceDir = collectModuleImports({
      path: 'packages/lib/foo.rs',
      body: 'use crate::thing;',
    });
    assert.deepEqual([...rustWithoutSourceDir], ['packages/lib/thing']);

    const php = collectModuleImports({
      path: 'app/index.php',
      body: [
        '  require   "./multi.php";',
        "\tinclude_once\t__DIR__   .   '/tabbed.php';",
        'require_once(__DIR__."/paren.php");',
        "const text = \"require '/fake.php'\";",
      ].join('\n'),
    });
    assert.deepEqual([...php].sort(), [
      'app/multi',
      'app/paren',
      'app/tabbed',
    ]);

    const java = collectModuleImports({
      path: 'src/main/java/App.java',
      body: [
        '  import   java.util.Map ;',
        'import   static   java.lang.Math.max;',
        '\timport\tjava.util.Set;',
        'const text = "import java.util.Fake;";',
      ].join('\n'),
    });
    assert.deepEqual([...java].sort(), [
      'java/lang/Math/max',
      'java/util/Map',
      'java/util/Set',
    ]);

    const go = collectModuleImports({
      path: 'cmd/main.go',
      body: [
        'import"fmt"',
        '  import   "spaced.example/pkg"',
        'import(',
        '\t"block.example/one"',
        ')',
        'let text = `import "fake.example/pkg"`;',
      ].join('\n'),
    });
    assert.deepEqual([...go].sort(), [
      'block.example/one',
      'fmt',
      'spaced.example/pkg',
    ]);
  });

  it('handles Go package suffix boundaries and Java package suffixes', () => {
    assert.equal(
      importsTarget(new Set(['pkg/service']), 'src/pkg/service/service.go'),
      true,
    );
    assert.equal(
      importsTarget(new Set(['pkg/service']), 'src/pkg/service/service.ts'),
      false,
    );
    assert.equal(
      importsTarget(new Set(['a/b/c']), 'src/c/c.go'),
      false,
    );
    assert.equal(
      importsTarget(new Set(['a/b/c']), 'src/b/c/c.go'),
      true,
    );
    assert.equal(
      importsTarget(new Set(['java/util/List']), 'src/myjava/util/List.java'),
      false,
    );
  });
});
