import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildContextualState } from './context.ts';
import { buildRequestBody, stateFitsBudget } from './model.ts';

function withProject(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'sideroom-jev-context-'));
  try {
    run(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function add(root: string, path: string, body: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

test('prioritizes direct consumers before imports, capped at four', () => {
  withProject((root) => {
    const body = [
      "import './a';",
      "import './b';",
      "import './c';",
      'export const main = true;',
    ].join('\n');
    add(root, 'src/main.ts', body);
    for (const name of ['a', 'b', 'c']) {
      add(root, `src/${name}.ts`, `export const ${name} = true;`);
    }
    add(root, 'src/consumer.ts', "import './main';");
    add(root, 'src/consumer2.ts', "import './main';");
    const state = buildContextualState(root, 'src/main.ts', body, 'write', [
      { line: 4, text: 'export const main = true;' },
    ]);
    assert.deepEqual(
      state?.context.files.map((file) => [file.path, file.relation]),
      [
        ['src/consumer.ts', 'consumer'],
        ['src/consumer2.ts', 'consumer'],
        ['src/a.ts', 'imported'],
        ['src/b.ts', 'imported'],
      ],
    );
    assert.equal(state?.context.partial, true);
    assert.ok(
      state && buildRequestBody(state).questions['dependency-direction'],
    );
  });
});

test('never sends ignored, sensitive, hidden or symlinked neighbouring files', () => {
  withProject((root) => {
    const body = [
      "import './visible';",
      "import './blocked';",
      "import './secret-key';",
      "import './apiKey';",
      "import './secrets';",
      "import './linked';",
    ].join('\n');
    add(root, 'src/main.ts', body);
    add(root, '.gitignore', 'src/blocked.ts\n');
    add(root, 'src/visible.ts', 'export const visible = true;');
    add(root, 'src/blocked.ts', 'export const blocked = true;');
    add(root, 'src/secret-key.ts', 'export const secret = true;');
    add(root, 'src/apiKey.ts', 'export const apiKey = true;');
    add(root, 'src/secrets.ts', 'export const secrets = true;');
    add(root, '.hidden/more.ts', "import '../src/main';");
    const outside = mkdtempSync(join(tmpdir(), 'sideroom-jev-outside-'));
    try {
      add(outside, 'outside.ts', 'export const outside = true;');
      symlinkSync(join(outside, 'outside.ts'), join(root, 'src/linked.ts'));
      const state = buildContextualState(root, 'src/main.ts', body, 'edit', [
        { line: 1, text: "import './visible';" },
      ]);
      assert.deepEqual(
        state?.context.files.map((file) => file.path),
        ['src/visible.ts'],
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test('does not treat comments or other quoted strings as imports', () => {
  withProject((root) => {
    add(root, 'src/hidden.ts', 'export const hidden = true;');
    add(root, 'src/hidden.go', 'package hidden');
    const examples = [
      {
        path: 'src/main.ts',
        body: "// import './hidden';\nconst text = \"import './hidden';\";",
      },
      {
        path: 'src/main.go',
        body: 'package main\nconst label = "project/src/hidden"',
      },
    ];
    for (const example of examples) {
      const state = buildContextualState(
        root,
        example.path,
        example.body,
        'edit',
        [{ line: 1, text: 'const changed = true;' }],
      );
      assert.deepEqual(state?.context.files, []);
    }
  });
});

test('omits whole neighbours that exceed the byte budget, keeping the changed file', () => {
  withProject((root) => {
    const body = `import './huge';\nexport const changed = '${'y'.repeat(3_000)}';`;
    add(root, 'src/huge.ts', `export const text = '${'x'.repeat(30_000)}';`);
    const state = buildContextualState(root, 'src/main.ts', body, 'edit', [
      { line: 1, text: "import './huge';" },
      { line: 2, text: 'export const changed = true;' },
    ]);
    assert.equal(state?.file.body, body);
    assert.deepEqual(state?.context.files, []);
    assert.equal(state?.context.partial, true);
    assert.ok(state && stateFitsBudget(state));
    assert.equal(
      state && buildRequestBody(state).questions['dependency-direction'],
      undefined,
    );
  });
});

test('resolves direct source imports without guessing unrelated files', () => {
  withProject((root) => {
    const cases = [
      {
        source: 'src/controller.py',
        body: 'from .service import save',
        related: 'src/service.py',
      },
      {
        source: 'src/main.rs',
        body: 'use crate::domain::order;',
        related: 'src/domain/order.rs',
      },
      {
        source: 'src/main/java/com/app/Controller.java',
        body: 'import com.app.Service;',
        related: 'src/main/java/com/app/Service.java',
      },
      {
        source: 'src/main.go',
        body: 'import "example.com/project/internal/service"',
        related: 'src/internal/service/service.go',
      },
    ];
    for (const example of cases) {
      add(root, example.related, 'source code');
      const state = buildContextualState(
        root,
        example.source,
        example.body,
        'edit',
        [{ line: 1, text: example.body }],
      );
      assert.deepEqual(
        state?.context.files.map((file) => file.path),
        [example.related],
      );
    }
  });
});

test('skips review if the complete changed file cannot fit', () => {
  withProject((root) => {
    const body = 'x'.repeat(33_000);
    assert.equal(
      buildContextualState(root, 'src/main.ts', body, 'write', []),
      undefined,
    );
  });
});

test('reserves relevant tests and consumers ahead of import-heavy context', () => {
  withProject((root) => {
    const body = Array.from(
      { length: 5 },
      (_, index) => `import './dependency${index}';`,
    ).join('\n');
    for (let index = 0; index < 5; index += 1) {
      add(root, `src/dependency${index}.ts`, 'export const ready = true;');
    }
    add(
      root,
      'src/main.test.ts',
      "import './main';\nassert.equal(main(), true);",
    );
    add(root, 'src/controller.ts', "import './main';");
    const state = buildContextualState(root, 'src/main.ts', body, 'edit', [
      { line: 1, text: 'export const main = () => false;' },
    ]);
    assert.deepEqual(
      state?.context.files.slice(0, 2).map((file) => file.relation),
      ['test', 'consumer'],
    );
    assert.equal(state?.context.files.length, 4);
    assert.equal(state?.context.partial, true);
    assert.ok(state && buildRequestBody(state).questions['test-quality']);
    assert.ok(
      state && buildRequestBody(state).questions['contract-compatibility'],
    );
  });
});

test('recognizes sibling convention tests without importing unrelated same-name files', () => {
  withProject((root) => {
    add(root, 'src/order_test.go', 'package order');
    add(root, 'elsewhere/order_test.go', 'package order');
    const source = buildContextualState(
      root,
      'src/order.go',
      'package order',
      'edit',
      [{ line: 1, text: 'package order' }],
    );
    assert.deepEqual(
      source?.context.files.map((file) => file.path),
      ['src/order_test.go'],
    );
    add(root, 'src/order.go', 'package order');
    const testState = buildContextualState(
      root,
      'src/order_test.go',
      'package order',
      'edit',
      [{ line: 1, text: 'package order' }],
    );
    assert.ok(
      testState && buildRequestBody(testState).questions['test-quality'],
    );
  });
});

test('resolves TypeScript aliased imports and consumers from tsconfig.json', () => {
  withProject((root) => {
    add(
      root,
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@/*': ['src/*'] },
        },
      }),
    );
    const body = "import { helper } from '@/lib/helper';\nexport const run = helper;";
    add(root, 'src/main.ts', body);
    add(root, 'src/lib/helper.ts', 'export const helper = () => 1;');
    add(root, 'src/consumer.ts', "import { run } from '@/main';\nrun();");

    const state = buildContextualState(root, 'src/main.ts', body, 'edit', [
      { line: 2, text: 'export const run = helper;' },
    ]);
    assert.deepEqual(
      state?.context.files.map((file) => [file.path, file.relation]),
      [
        ['src/consumer.ts', 'consumer'],
        ['src/lib/helper.ts', 'imported'],
      ],
    );

    const withoutConsumers = buildContextualState(
      root,
      'src/main.ts',
      body,
      'edit',
      [{ line: 2, text: 'export const run = helper;' }],
      { scanForConsumers: false },
    );
    assert.deepEqual(
      withoutConsumers?.context.files.map((file) => [file.path, file.relation]),
      [['src/lib/helper.ts', 'imported']],
    );
  });
});

test('warns once on invalid tsconfig.json without breaking relative imports', () => {
  withProject((root) => {
    const warnings: string[] = [];
    add(root, 'tsconfig.json', '{ invalid');
    add(root, 'src/dep.ts', 'export const dep = 1;');
    const body = "import { dep } from './dep';\nexport const x = dep;";
    add(root, 'src/main.ts', body);

    const first = buildContextualState(
      root,
      'src/main.ts',
      body,
      'edit',
      [{ line: 2, text: 'export const x = dep;' }],
      { onWarning: (message) => warnings.push(message) },
    );
    const second = buildContextualState(
      root,
      'src/main.ts',
      body,
      'edit',
      [{ line: 2, text: 'export const x = dep;' }],
      { onWarning: (message) => warnings.push(message) },
    );

    assert.deepEqual(
      first?.context.files.map((file) => file.path),
      ['src/dep.ts'],
    );
    assert.deepEqual(
      second?.context.files.map((file) => file.path),
      ['src/dep.ts'],
    );
    assert.equal(warnings.length, 1);
  });
});

test('refuses to build state for a sensitive or hidden edited file', () => {
  withProject((root) => {
    add(root, 'src/secret-config.ts', 'export const token = "x";');
    add(root, '.hidden/app.ts', 'export const hidden = true;');
    assert.equal(
      buildContextualState(
        root,
        'src/secret-config.ts',
        'export const token = "x";',
        'edit',
        [{ line: 1, text: 'export const token = "x";' }],
      ),
      undefined,
    );
    assert.equal(
      buildContextualState(
        root,
        '.hidden/app.ts',
        'export const hidden = true;',
        'edit',
        [{ line: 1, text: 'export const hidden = true;' }],
      ),
      undefined,
    );
  });
});

test('skips related files when maxRelatedFiles is zero', () => {
  withProject((root) => {
    add(root, 'src/dep.ts', 'export const dep = 1;');
    const body = "import { dep } from './dep';\nexport const x = dep;";
    add(root, 'src/main.ts', body);
    const state = buildContextualState(
      root,
      'src/main.ts',
      body,
      'edit',
      [{ line: 2, text: 'export const x = dep;' }],
      { maxRelatedFiles: 0 },
    );
    assert.deepEqual(state?.context.files, []);
    assert.equal(state?.context.partial, true);
  });
});

test('uses direct imports and nearby tests without scanning the project', () => {
  withProject((root) => {
    const body = "import './helper';\nexport const main = true;";
    add(root, 'src/main.ts', body);
    add(root, 'src/helper.ts', 'export const helper = true;');
    add(root, 'src/consumer.ts', "import './main';");
    add(root, 'src/__tests__/main.test.ts', "import '../main';");

    const state = buildContextualState(
      root,
      'src/main.ts',
      body,
      'write',
      [{ line: 2, text: 'export const main = true;' }],
      { scanForConsumers: false },
    );

    assert.deepEqual(
      state?.context.files.map((file) => [file.path, file.relation]),
      [
        ['src/__tests__/main.test.ts', 'test'],
        ['src/helper.ts', 'imported'],
      ],
    );
  });
});

test('finds the source a nearby test covers', () => {
  withProject((root) => {
    const body = "import './main';\nimport { expect } from 'node:test';";
    add(root, 'src/main.ts', 'export const main = true;');
    add(root, 'src/tests/main.test.ts', body);

    const state = buildContextualState(
      root,
      'src/tests/main.test.ts',
      body,
      'write',
      [],
      { scanForConsumers: false },
    );

    assert.equal(state?.context.files[0]?.path, 'src/main.ts');
    assert.equal(state?.context.files[0]?.relation, 'imported');
  });
});

test('direct mode excludes symlinks, gitignored files and skipped directories', () => {
  withProject((root) => {
    const outside = mkdtempSync(join(tmpdir(), 'sideroom-jev-outside-'));
    try {
      const outsideFile = join(outside, 'leak.ts');
      writeFileSync(outsideFile, 'export const secret = 1;');
      add(root, '.gitignore', 'src/ignored.ts\n');
      add(root, 'src/ignored.ts', 'export const ignored = 1;');
      add(root, 'node_modules/pkg/index.ts', 'export const dep = 1;');
      add(root, 'src/ok.ts', 'export const ok = 1;');
      symlinkSync(outsideFile, join(root, 'src/linked.ts'));
      symlinkSync(outside, join(root, 'src/__tests__'));
      const body = [
        "import './ok';",
        "import './ignored';",
        "import './linked';",
        "import '../node_modules/pkg';",
        'export const main = true;',
      ].join('\n');
      add(root, 'src/main.ts', body);

      const state = buildContextualState(
        root,
        'src/main.ts',
        body,
        'write',
        [{ line: 5, text: 'export const main = true;' }],
        { scanForConsumers: false },
      );

      assert.deepEqual(
        state?.context.files.map((file) => file.path),
        ['src/ok.ts'],
      );
    } finally {
      rmSync(outside, { force: true, recursive: true });
    }
  });
});

test('scans consumers with ignore-file variants, negation, nested ignores, skipped dirs and sensitive paths', () => {
  withProject((root) => {
    const body = 'export const main = true;';
    add(root, 'src/main.ts', body);
    add(root, 'src/consumer-ok.ts', "import './main';");
    add(root, 'src/consumer-bad.ts', "import './main';");
    add(root, 'src/#hash.ts', "import './main';");
    add(root, 'src/rooted-ignored.ts', "import './main';");
    add(root, 'src/dot-ignored.ts', "import './main';");
    add(root, 'src/fd-ignored.ts', "import './main';");
    add(root, 'src/secret-token.ts', "import './main';");
    add(root, 'src/nested/consumer.ts', "import '../main';");
    add(root, 'src/nested/kept.ts', "import '../main';");
    add(root, '.hidden/consumer.ts', "import '../src/main';");
    for (const skipped of ['node_modules', 'dist', 'build', 'coverage']) {
      add(root, `${skipped}/consumer.ts`, "import '../src/main';");
    }
    add(
      root,
      '.gitignore',
      [
        '# comment line',
        '',
        'src/consumer-*.ts',
        '!src/consumer-ok.ts',
        '\\#hash.ts',
        '/rooted-ignored.ts',
      ].join('\n'),
    );
    add(root, '.ignore', '# ignore comment\ndot-ignored.ts\n');
    add(root, '.fdignore', '  # fd ignore comment\nfd-ignored.ts\n');
    add(root, 'src/nested/.gitignore', '# nested\nconsumer.ts\n');

    const state = buildContextualState(
      root,
      'src/main.ts',
      body,
      'write',
      [{ line: 1, text: body }],
      { maxRelatedFiles: 8 },
    );

    assert.deepEqual(
      state?.context.files.map((file) => [file.path, file.relation]),
      [
        ['src/consumer-ok.ts', 'consumer'],
        ['src/nested/kept.ts', 'consumer'],
      ],
    );
    assert.equal(state?.context.partial, false);
  });
});

test('direct mode honors ignore variants, negation, nested ignores, sizes, and nearby test naming', () => {
  withProject((root) => {
    const body = [
      "import './imported';",
      "import './ignored';",
      "import './huge';",
      "import './dot-ignore';",
      "import './fd-ignore';",
      "import './keep.skip.ts';",
      "import './missing';",
      "import '../shared';",
      'export const main = true;',
    ].join('\n');
    add(root, 'src/nested/main.ts', body);
    add(root, 'src/nested/imported.ts', 'export const imported = 1;');
    add(root, 'src/nested/ignored.ts', 'export const ignored = 1;');
    add(root, 'src/nested/huge.ts', `export const huge = '${'x'.repeat(33_000)}';`);
    add(root, 'src/nested/dot-ignore.ts', 'export const dot = 1;');
    add(root, 'src/nested/fd-ignore.ts', 'export const fd = 1;');
    add(root, 'src/nested/keep.skip.ts', 'export const keep = 1;');
    add(root, 'src/shared.ts', 'export const shared = 1;');
    add(root, '.gitignore', '*.skip.ts\n!keep.skip.ts\nsrc/nested/ignored.ts\n');
    add(root, '.ignore', 'dot-ignore.ts\n');
    add(root, '.fdignore', 'fd-ignore.ts\n');
    add(root, 'src/nested/.gitignore', 'ignored.ts\n');
    for (const testName of [
      'main.test.ts',
      'main.spec.ts',
      'main_test.ts',
      'test_main.ts',
      'mainTest.java',
    ]) {
      add(root, `src/nested/${testName}`, "import '../main';");
    }
    add(root, 'src/nested/tests/main.test.ts', "import '../../main';");
    add(root, 'src/nested/other.test.ts', "import './main';");
    add(root, 'src/__tests__/main.test.ts', "import '../main';");

    const state = buildContextualState(
      root,
      'src/nested/main.ts',
      body,
      'edit',
      [{ line: 9, text: 'export const main = true;' }],
      { scanForConsumers: false, maxRelatedFiles: 10 },
    );

    assert.deepEqual(
      state?.context.files.map((file) => [file.path, file.relation]),
      [
        ['src/nested/main.spec.ts', 'test'],
        ['src/nested/main.test.ts', 'test'],
        ['src/nested/mainTest.java', 'test'],
        ['src/nested/main_test.ts', 'test'],
        ['src/nested/test_main.ts', 'test'],
        ['src/nested/tests/main.test.ts', 'test'],
        ['src/nested/imported.ts', 'imported'],
        ['src/nested/keep.skip.ts', 'imported'],
        ['src/shared.ts', 'imported'],
      ],
    );
    assert.equal(state?.context.partial, true);

    add(root, 'src/main2.ts', 'export const main2 = true;');
    add(root, 'src/__tests__/main2.test.ts', "import '../main2';");
    const parentNearby = buildContextualState(
      root,
      'src/main2.ts',
      'export const main2 = true;',
      'edit',
      [{ line: 1, text: 'export const main2 = true;' }],
      { scanForConsumers: false },
    );
    assert.deepEqual(
      parentNearby?.context.files.map((file) => [file.path, file.relation]),
      [['src/__tests__/main2.test.ts', 'test']],
    );
  });
});

test('marks scanning partial on deep trees and oversized consumers', () => {
  withProject((root) => {
    const deep = ['src', 'deep', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    mkdirSync(join(root, ...deep), { recursive: true });
    add(root, 'src/main.ts', 'export const main = true;');
    const state = buildContextualState(
      root,
      'src/main.ts',
      'export const main = true;',
      'write',
      [{ line: 1, text: 'export const main = true;' }],
      { scanForConsumers: true },
    );
    assert.deepEqual(state?.context.files, []);
    assert.equal(state?.context.partial, true);
  });

  withProject((root) => {
    add(root, 'src/main.ts', 'export const main = true;');
    add(
      root,
      'src/large.ts',
      `import './main';\nexport const value = '${'x'.repeat(33_000)}';`,
    );
    const state = buildContextualState(
      root,
      'src/main.ts',
      'export const main = true;',
      'write',
      [{ line: 1, text: 'export const main = true;' }],
      { scanForConsumers: true },
    );
    assert.deepEqual(state?.context.files, []);
    assert.equal(state?.context.partial, true);
  });
});

test('skips non-file or oversized tsconfig.json without warnings and keeps relative imports', () => {
  withProject((root) => {
    mkdirSync(join(root, 'tsconfig.json'));
    add(root, 'src/dep.ts', 'export const dep = 1;');
    const body = "import { dep } from './dep';\nexport const main = dep;";
    add(root, 'src/main.ts', body);
    const warnings: string[] = [];
    const state = buildContextualState(
      root,
      'src/main.ts',
      body,
      'write',
      [{ line: 2, text: 'export const main = dep;' }],
      { onWarning: (message) => warnings.push(message) },
    );
    assert.deepEqual(state?.context.files.map((file) => file.path), ['src/dep.ts']);
    assert.deepEqual(warnings, []);
  });

  withProject((root) => {
    add(root, 'tsconfig.json', ' '.repeat(33_000));
    add(root, 'src/dep.ts', 'export const dep = 1;');
    const body = "import { dep } from './dep';\nexport const main = dep;";
    add(root, 'src/main.ts', body);
    const warnings: string[] = [];
    const state = buildContextualState(
      root,
      'src/main.ts',
      body,
      'write',
      [{ line: 2, text: 'export const main = dep;' }],
      { onWarning: (message) => warnings.push(message) },
    );
    assert.deepEqual(state?.context.files.map((file) => file.path), ['src/dep.ts']);
    assert.deepEqual(warnings, []);
  });
});
