import assert from 'node:assert/strict';
import test from 'node:test';
import { LANGUAGE, type LanguageId } from '../../shared/language.ts';
import type { RuleId } from './catalog.ts';
import {
  evaluateAddedLines,
  evaluateContextualChange,
} from './checks.ts';
import type { AddedLine } from '../../shared/added-lines.ts';

test('flags any in every type position', () => {
  const positions = [
    'const id: any = 1;',
    'const id = value as any;',
    'const ids: Array<any> = [];',
    'const map: Record<string, any> = {};',
    'const ids: any[] = [];',
    'type Id = any;',
    'type Id = any | string;',
    'type Id = string | any;',
    'type Fn = () => any;',
    'type Key = keyof any;',
    'const payload = value satisfies any;',
    'const handler: () => any = callback;',
    'function consume(value: any): void {}',
    'interface Payload { value: any; }',
  ];

  for (const source of positions) {
    assert.deepEqual(ruleIdsFor(source), ['explicit-any'], source);
  }
});

test('flags any in multiline type aliases', () => {
  const aliases = [
    ['type Fn =', '  () => any;'],
    ['type Value =', '  | string', '  | any;'],
  ];

  for (const source of aliases) {
    assert.deepEqual(
      ruleIdsForLines(source),
      ['explicit-any'],
      source.join('\n'),
    );
  }
});

test('leaves any inside strings, comments, and identifiers alone', () => {
  const safe = [
    "const label = 'any';",
    '// any',
    'const anyValue = 1;',
    'const id = record.any;',
    'consume(any);',
    'const value = any;',
    'consume(value, any);',
    'const selected = ready ? fallback : any;',
    'const config = { any: 1 };',
    'const payload = { value: any };',
    'const any = 1; type Alias = typeof any;',
    'const compared = left<any>right;',
    "import { value as any } from './module.js';",
  ];

  for (const source of safe) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }
});

test('checks any and type suppression only in TypeScript', () => {
  const lines = ['const id = value as any;', '// @ts-nocheck'];

  for (const source of lines) {
    assert.deepEqual(ruleIdsFor(source, LANGUAGE.javascript), [], source);
  }
});

test('notes a suppressed type error but not the sanctioned form', () => {
  const suppressed = ['// @ts-ignore', '// @ts-nocheck'];

  for (const source of suppressed) {
    assert.deepEqual(ruleIdsFor(source), ['suppressed-type-errors'], source);
  }

  assert.deepEqual(
    ruleIdsFor('// @ts-expect-error: the stub has no types'),
    [],
  );
});

test('leaves quoted directives alone, including multiline templates', () => {
  const quoted = [
    "const note = '// @ts-ignore';",
    'const note = "see @ts-nocheck";',
  ];

  for (const source of quoted) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }

  assert.deepEqual(
    ruleIdsForLines(['const note = `', '// @ts-ignore', '`;']),
    [],
  );
  assert.deepEqual(ruleIdsFor('const id = 1; // @ts-ignore'), [
    'suppressed-type-errors',
  ]);
  assert.deepEqual(ruleIdsFor('// explains why @ts-ignore is not used'), []);
});

test('flags swallowed errors across Go, Rust, Python, promises, and log-only catches', () => {
  assert.deepEqual(
    ruleIdsForLines(['if err != nil {}'], LANGUAGE.go),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['if err != nil {', '  _ = err', '}'], LANGUAGE.go),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['let _ = save();'], LANGUAGE.rust),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['save().ok();'], LANGUAGE.rust),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['except ValueError:', '    continue'], LANGUAGE.python),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['except ValueError:', '    return None'], LANGUAGE.python),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['run().catch(() => null);'], LANGUAGE.typescript),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['try {', '  run();', '} catch (error) {', '  console.error(error);', '}'], LANGUAGE.typescript),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['try {', '  run();', '} catch (error) {', '  return false;', '}'], LANGUAGE.typescript),
    ['explicit-error-handling'],
  );
});

test('scopes debug artifacts per language and flags new language-specific markers', () => {
  assert.deepEqual(ruleIdsFor('console.trace(user);', LANGUAGE.typescript), [
    'debug-artifacts',
  ]);
  assert.deepEqual(ruleIdsFor('print(user);', LANGUAGE.typescript), []);
  assert.deepEqual(ruleIdsFor('breakpoint()', LANGUAGE.python), [
    'debug-artifacts',
  ]);
  assert.deepEqual(ruleIdsFor('fmt.Println(user)', LANGUAGE.go), [
    'debug-artifacts',
  ]);
  assert.deepEqual(ruleIdsFor('System.out.println(user);', LANGUAGE.java), [
    'debug-artifacts',
  ]);
});

test('ignores TODO inside string literals and flags case-insensitive TODO comments and arr', () => {
  assert.deepEqual(ruleIdsFor("const text = '// TODO: fixture';"), []);
  assert.deepEqual(ruleIdsFor('// todo: remove me'), ['comments']);
  assert.deepEqual(ruleIdsFor('const arr = [];'), ['clear-names']);
});

test('reports violation metadata, deduplicates same-line findings, and honors structural option', () => {
  const violations = violationsForLines(
    ['if (a) return 1; if (b) return 2;'],
    LANGUAGE.typescript,
  );
  assert.deepEqual(violations, [
    {
      ruleId: 'braced-conditionals',
      severity: 'block',
      message: '[braced-conditionals] Wrap the conditional body in braces.',
      line: 7,
    },
  ]);

  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'if (a) return 1;' },
    ], { structural: false }),
    [],
  );
  assert.deepEqual(
    evaluateAddedLines(
      LANGUAGE.typescript,
      [{ line: 1, text: 'type Alias = any;' }],
      { structural: false },
    ).map((violation) => violation.ruleId),
    ['explicit-any'],
  );
  assert.deepEqual(
    evaluateAddedLines(
      LANGUAGE.typescript,
      [
        { line: 1, text: 'if (a) return 1;' },
        { line: 2, text: 'try { work(); } catch (error) {}' },
      ],
      { structural: false },
    ),
    [],
  );
  assert.deepEqual(
    evaluateAddedLines(
      LANGUAGE.typescript,
      [{ line: 1, text: 'const value: any = 1;' }],
      { structural: false },
    ).map((violation) => violation.ruleId),
    ['explicit-any'],
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'type A = any;' },
      { line: 2, text: 'type B = string;' },
    ]).map((violation) => violation.line),
    [1],
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'type A = Promise<Array<any>>;' },
      { line: 2, text: 'type Fn = (value: string) => { result: any; };' },
      { line: 3, text: 'type NoSemi = any' },
    ]).map((violation) => violation.line),
    [1, 2, 3],
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'type Safe = typeof any;' },
      { line: 2, text: 'type Safe2 = Namespace.any;' },
      { line: 3, text: 'type Safe3 = { any: string };' },
      { line: 4, text: 'type Safe4 = (any: string) => void;' },
      { line: 5, text: 'type Safe5 = typeof any;' },
      { line: 6, text: 'type AnyInArray = any[];' },
    ]).map((violation) => violation.line),
    [6],
  );
});

test('checks braced conditionals, else branches, nested parens, and malformed headers', () => {
  assert.deepEqual(ruleIdsFor('if (a) { work(); }'), []);
  assert.deepEqual(ruleIdsFor('for (const item of items) { work(item); }'), []);
  assert.deepEqual(ruleIdsFor('while (ready) { work(); }'), []);
  assert.deepEqual(ruleIdsFor('if ((a) && (b)) return 1;'), ['braced-conditionals']);
  assert.deepEqual(ruleIdsFor('if (a) return 1;'), ['braced-conditionals']);
  assert.deepEqual(ruleIdsFor('else return 1;'), ['braced-conditionals']);
  assert.deepEqual(ruleIdsFor('if (a) { run(); } else return 1;'), [
    'braced-conditionals',
  ]);
  assert.deepEqual(ruleIdsFor('if (a) { run(); } else { stop(); }'), []);
  assert.deepEqual(ruleIdsFor('if (a) { run(); } else if (b) { stop(); }'), []);
  assert.deepEqual(
    ruleIdsForLines(['if (a) return 1;', 'else return 2;']),
    ['braced-conditionals', 'braced-conditionals'],
  );
  assert.deepEqual(
    ruleIdsForLines(['if (a) { run(); }', 'else', '  stop();']),
    ['braced-conditionals'],
  );
  assert.deepEqual(ruleIdsFor('if (a) return 1'), ['braced-conditionals']);
  assert.deepEqual(ruleIdsFor('if (a'), []);
  assert.deepEqual(ruleIdsFor('if (a)'), []);
  assert.deepEqual(ruleIdsFor('else'), []);
  assert.deepEqual(ruleIdsFor('if (a) { run(); }'), []);
});

test('checks python inline suites and skips braced checks for python or generic', () => {
  for (const source of [
    'if x: return 1',
    '  elif x: pass',
    'else: raise ValueError()',
    'for x in xs: break',
    'while x: continue',
    'with open(path) as f: yield 1',
    'try: assert x',
    'except ValueError: print(x)',
    'finally: return',
    'def f(): lambda x: x',
    'class C: pass',
  ]) {
    assert.deepEqual(
      ruleIdsFor(source, LANGUAGE.python),
      ['braced-conditionals'],
      source,
    );
  }
  for (const source of [
    'if x:',
    '    return 1',
    'if x: value = 1',
    'result = "if x: return 1"',
    'value = 1 # if x: return 1',
  ]) {
    assert.deepEqual(ruleIdsFor(source, LANGUAGE.python), [], source);
  }
  assert.deepEqual(ruleIdsFor('if (a) return 1;', LANGUAGE.generic), []);
});

test('detects python swallowed except statements in inline and indented blocks', () => {
  const inlineCases: Array<[string, readonly RuleId[]]> = [
    ['except ValueError: pass', ['braced-conditionals', 'explicit-error-handling']],
    ['except ValueError: continue', ['braced-conditionals', 'explicit-error-handling']],
    ['except ValueError: return None', ['braced-conditionals', 'explicit-error-handling']],
    ['except ValueError: ...', ['explicit-error-handling']],
  ];
  for (const [source, expected] of inlineCases) {
    assert.deepEqual(
      ruleIdsFor(source, LANGUAGE.python),
      expected,
      source,
    );
  }
  assert.deepEqual(
    ruleIdsFor('except ValueError: handle(error)', LANGUAGE.python),
    [],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', '    raise RuntimeError()'],
      LANGUAGE.python,
    ),
    [],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', '    pass', '    continue'],
      LANGUAGE.python,
    ),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', '    pass', '    raise'],
      LANGUAGE.python,
    ),
    [],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['try:', '    work()', 'except ValueError as error:', '    return None'],
      LANGUAGE.python,
    ),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', '', '    ...', '    pass'],
      LANGUAGE.python,
    ),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    evaluateAddedLines(
      LANGUAGE.python,
      [
        { line: 10, text: 'except ValueError: return None' },
        { line: 20, text: 'except TypeError:' },
        { line: 21, text: '    pass' },
      ],
    )
      .filter((violation) => violation.ruleId === 'explicit-error-handling')
      .map((violation) => violation.line),
    [10, 20],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', 'done()'],
      LANGUAGE.python,
    ),
    ['explicit-error-handling'],
  );
});

test('detects swallowed errors across catch, promise, go, rust, and generic languages', () => {
  for (const source of [
    'try { work(); } catch {}',
    'try { work(); } catch (error) {}',
    'try { work(); } catch (error) { // ignored\n}',
    'try { work(); } catch (error) { /* ignored */ }',
  ]) {
    assert.deepEqual(ruleIdsForLines(source.split('\n')), [
      'explicit-error-handling',
    ], source);
  }
  for (const line of [
    'try { work(); } catch (error) { return; }',
    'try { work(); } catch (error) { return null; }',
    'try { work(); } catch (error) { return undefined; }',
    'try { work(); } catch (error) { return false; }',
    'try { work(); } catch (error) { return 0; }',
    'try { work(); } catch (error) { return void 0; }',
  ]) {
    assert.deepEqual(ruleIdsFor(line), ['explicit-error-handling'], line);
  }
  assert.deepEqual(
    ruleIdsFor('try { work(); } catch (error) { return true; }'),
    [],
  );
  for (const line of [
    'run().catch(() => {});',
    'run().catch((error) => null);',
    'run().catch(() => undefined);',
    'run().catch(() => false);',
  ]) {
    assert.deepEqual(ruleIdsFor(line), ['explicit-error-handling'], line);
  }
  assert.deepEqual(ruleIdsFor('run().catch(error => null);'), []);
  assert.deepEqual(ruleIdsFor('run().catch(() => { recover(); });'), []);
  assert.deepEqual(ruleIdsFor('run().catch(() => true);'), []);
  for (const [line, expected] of [
    ['try { work(); } catch (e) { console.error(e); }', ['explicit-error-handling']],
    [
      'try { work(); } catch (e) { console.warn(e); console.info(e); }',
      ['explicit-error-handling'],
    ],
    [
      'try { work(); } catch (e) { console.log(e) }',
      ['debug-artifacts', 'explicit-error-handling'],
    ],
  ] as const) {
    assert.deepEqual(ruleIdsFor(line), expected, line);
  }
  assert.deepEqual(
    ruleIdsFor('try { work(); } catch (e) { console.table(e); }'),
    [],
  );
  assert.deepEqual(ruleIdsFor('// catch (e) handled'), []);

  assert.deepEqual(
    ruleIdsForLines(['if err != nil {}'], LANGUAGE.go),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['if err != nil {', '  _ = err', '}'], LANGUAGE.go),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsFor('if err != nil { return err }', LANGUAGE.go),
    [],
  );
  assert.deepEqual(ruleIdsFor('if err != nil { log(err) }', LANGUAGE.go), []);
  assert.deepEqual(
    ruleIdsForLines(['let _ = save();'], LANGUAGE.rust),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsForLines(['save().ok();'], LANGUAGE.rust),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsFor('let result = save().ok();', LANGUAGE.rust),
    [],
  );
  assert.deepEqual(
    ruleIdsFor('return save().ok();', LANGUAGE.rust),
    [],
  );
  assert.deepEqual(ruleIdsFor('save().unwrap();', LANGUAGE.rust), []);
  assert.deepEqual(
    ruleIdsFor('save().ok();', LANGUAGE.typescript),
    [],
  );
  assert.deepEqual(
    ruleIdsFor('except ValueError: pass', LANGUAGE.generic),
    [],
  );
});

test('flags debug artifacts for each language and ignores nearby safe calls', () => {
  const cases: Array<[LanguageId, string]> = [
    [LANGUAGE.typescript, 'console.log(value);'],
    [LANGUAGE.typescript, 'console.debug(value);'],
    [LANGUAGE.typescript, 'console.trace(value);'],
    [LANGUAGE.typescript, 'debugger;'],
    [LANGUAGE.javascript, 'console.log(value);'],
    [LANGUAGE.javascript, 'debugger;'],
    [LANGUAGE.python, 'print(value)'],
    [LANGUAGE.python, '  print (value)'],
    [LANGUAGE.python, 'breakpoint()'],
    [LANGUAGE.go, 'fmt.Println(value)'],
    [LANGUAGE.go, 'fmt.Print(value)'],
    [LANGUAGE.go, 'fmt.Printf("%v", value)'],
    [LANGUAGE.rust, 'dbg!(value);'],
    [LANGUAGE.java, 'System.out.println(value);'],
    [LANGUAGE.java, 'System.out.print(value);'],
    [LANGUAGE.php, 'var_dump($value);'],
    [LANGUAGE.php, 'dd($value);'],
    [LANGUAGE.php, 'dump($value);'],
  ];
  for (const [language, source] of cases) {
    assert.deepEqual(
      ruleIdsFor(source, language),
      ['debug-artifacts'],
      `${language}:${source}`,
    );
  }
  const safeCases: Array<[LanguageId, string]> = [
    [LANGUAGE.typescript, 'console.info(value);'],
    [LANGUAGE.python, 'output = print(value)'],
    [LANGUAGE.python, 'print_value()'],
    [LANGUAGE.go, 'fmt.Sprintf(value)'],
    [LANGUAGE.rust, 'debug!(value);'],
    [LANGUAGE.java, 'System.err.println(value);'],
    [LANGUAGE.php, 'dump_value($value);'],
    [LANGUAGE.generic, 'console.log(value);'],
  ];
  for (const [language, source] of safeCases) {
    assert.deepEqual(ruleIdsFor(source, language), [], `${language}:${source}`);
  }
});

test('flags comments, commented code, and code-like comments only when appropriate', () => {
  for (const source of [
    '// TODO: clean this',
    '// FIXME later',
    '// XXX remove',
    '// HACK workaround',
    '/* TODO: block */',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['comments'], source);
  }
  assert.deepEqual(ruleIdsFor('/* TODO: block'), ['comments']);
  assert.deepEqual(ruleIdsFor('const note = "// TODO: not a comment";'), []);
  assert.deepEqual(ruleIdsFor('const note = "http://example.test";'), []);
  for (const source of [
    '// if (ready) return;',
    '// const value = 1;',
    '// function run() {}',
    '# return value',
    '// console.log(value)',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['comments'], source);
  }
  assert.deepEqual(ruleIdsFor('// explains if the value is ready'), []);
  assert.deepEqual(ruleIdsFor('// comment with semicolon;'), ['comments']);
  assert.deepEqual(ruleIdsFor('# comment with braces {}'), ['comments']);
  assert.deepEqual(ruleIdsFor('// ordinary comment.'), []);
  assert.deepEqual(
    ruleIdsForLines(['// todo: first', '// regular'], LANGUAGE.python),
    ['comments'],
  );
});

test('flags clear names in declarations, assignments, and function parameters', () => {
  for (const source of [
    'const arr = [];',
    'const info = 1;',
    'const obj = {};',
    'const temp = 1;',
    'const tmp = 2;',
    'const val = 3;',
    'const x = 4;',
    'let arr = [];',
    'var obj = {};',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['clear-names'], source);
  }
  for (const source of [
    'arr = [];',
    '  temp = 1;',
    'val := 3;',
    'x = 5;',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['clear-names'], source);
  }
  for (const source of [
    'const array = [];',
    'const supertemp = 1;',
    'maximum = 2;',
    'const arrow = 1;',
  ]) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }
  for (const source of [
    'function calculate(temp) {}',
    'function calculate(a, obj = {}) {}',
    'const calculate = function (info) {};',
    'def load(info):',
    'fn process(tmp: i32) {}',
    '(val, other) => value',
    'function f(a = 1, x = 2) {}',
    'function f({ temp }) {}',
  ]) {
    const language = source.startsWith('def ')
      ? LANGUAGE.python
      : source.startsWith('fn ')
        ? LANGUAGE.rust
        : LANGUAGE.typescript;
    assert.deepEqual(ruleIdsFor(source, language), ['clear-names'], source);
  }
  for (const source of [
    'function calculate(value) {}',
    'def load(value):',
    'fn process(value: i32) {}',
    '(value, other) => value',
    'value => value',
    'const fn = (value) => value;',
    'method(temp) {}',
    'function f(/* temp */ value) {}',
  ]) {
    const language = source.startsWith('def ')
      ? LANGUAGE.python
      : source.startsWith('fn ')
        ? LANGUAGE.rust
        : LANGUAGE.typescript;
    assert.deepEqual(ruleIdsFor(source, language), [], source);
  }
});

test('flags suppressed type errors and focused tests with contextual options', () => {
  for (const source of [
    '// @ts-ignore',
    '// @ts-nocheck',
    '/* @ts-ignore */',
    'const value = 1; // @ts-ignore',
    '// @ts-nocheck because reasons',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['suppressed-type-errors'], source);
  }
  for (const source of [
    '// @ts-expect-error: explained',
    '// see @ts-ignore in docs',
    'const note = "// @ts-ignore";',
    'const note = "/* @ts-nocheck */";',
  ]) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }
  const focusedLines = [
    "it.only('case', () => {});",
    "test.only('case', () => {});",
    "describe.only('suite', () => {});",
    "context.only('suite', () => {});",
    "suite.only('suite', () => {});",
    "fit('case', () => {});",
    "fdescribe('suite', () => {});",
    "fcontext('suite', () => {});",
    'it.only (x)',
  ];
  for (const line of focusedLines) {
    assert.deepEqual(ruleIdsFor(line), [], `${line} default`);
    assert.deepEqual(
      evaluateAddedLines(
        LANGUAGE.typescript,
        [{ line: 1, text: line }],
        { testFile: true },
      ).map((violation) => violation.ruleId),
      ['focused-tests'],
      line,
    );
  }
  for (const source of [
    'obj.test.only(x)',
    'benefit(x)',
    'it.onlySomething(x)',
    'fitness(x)',
    'myfdescribe(x)',
  ]) {
    assert.deepEqual(
      evaluateAddedLines(
        LANGUAGE.typescript,
        [{ line: 1, text: source }],
        { testFile: true },
      ),
      [],
      source,
    );
  }
});

test('handles whitespace and boundary variants in swallowed-error patterns', () => {
  const tsSwallow = [
    'try{}catch(e){}',
    'try{}catch{}',
    'try{}catch   (e)   {   }',
    'try\n{}\ncatch\n(e)\n{\n}',
    'try{}catch(e){return;}',
    'try{}catch(e){  return  null ;  }',
    'try{}catch{return void   0;}',
    'try{}catch(e){return null}',
    'try{}catch(e){ return;   }',
    'run().catch(()=>{})',
    'run().catch((e)=>false)',
    'run().catch(  (  error  )  =>  {   }  )',
    'run().catch(( ) => null )',
    'try{}catch(e){console.error(e);console.warn(e);}',
    'try{}catch  (e)  {   console.error(e);   console.warn(e);   }',
  ];
  for (const source of tsSwallow) {
    assert.deepEqual(
      ruleIdsForLines(source.split('\n')),
      ['explicit-error-handling'],
      source,
    );
  }
  for (const source of [
    'if err!=nil{}',
    'if   err   !=   nil   {   }',
    '\tif\terr\t!=\tnil\t{\t}',
    'if err != nil {  _  =  err ; }',
    'if err!=nil{_=err;}',
    'if   err   !=   nil   {   _   =   err   }',
  ]) {
    assert.deepEqual(
      ruleIdsForLines(source.split('\n'), LANGUAGE.go),
      ['explicit-error-handling'],
      source,
    );
  }
  for (const source of [
    'let   _   =   save();',
    'let _=save();',
    '\tlet\t_\t=\tsave();',
    '  save().ok() ;',
    'save().ok();   ',
    '\tsave().ok();\t',
  ]) {
    assert.deepEqual(
      ruleIdsForLines([source], LANGUAGE.rust),
      ['explicit-error-handling'],
      source,
    );
  }
  for (const source of [
    '  let value = save().ok();',
    '  const value = save().ok();',
    '  static VALUE: bool = save().ok();',
  ]) {
    assert.deepEqual(ruleIdsForLines([source], LANGUAGE.rust), [], source);
  }
  const multiline = evaluateAddedLines(LANGUAGE.typescript, [
    { line: 1, text: 'const ok = 1;' },
    { line: 2, text: 'try {' },
    { line: 3, text: '  work();' },
    { line: 4, text: '} catch (e) {}' },
  ]);
  assert.deepEqual(
    multiline
      .filter((item) => item.ruleId === 'explicit-error-handling')
      .map((item) => item.line),
    [4],
  );
  assert.deepEqual(
    ruleIdsForLines(
      ['except ValueError:', '    pass   ', '    return   None'],
      LANGUAGE.python,
    ),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsFor('try { work(); } catch {}', LANGUAGE.generic),
    [],
  );
});

test('handles whitespace variants in comments, debug markers, explicit any, focused tests, and aliases', () => {
  for (const source of [
    '//TODO: no space',
    '//   TODO: multiple spaces',
    '#TODO',
    '/*TODO*/',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['comments'], source);
  }
  for (const source of [
    '   // if (x) work();',
    '//if (x) work();',
    '   // note;',
    '// note;   ',
    '   // if (x) work()',
    '//if (x) work()',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['comments'], source);
  }
  for (const source of [
    '//TODO: ignored outside comment',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['comments'], source);
  }
  assert.deepEqual(ruleIdsFor('const value = 1; // note;'), []);
  for (const source of [
    '// note; const value = 1',
    '// ordinary comment',
    'save().ok(); const value = 1;',
  ]) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }
  assert.deepEqual(
    ruleIdsForLines(['const value = let _ = save();'], LANGUAGE.rust),
    [],
  );
  assert.deepEqual(
    ruleIdsForLines(['if x:return 1'], LANGUAGE.python),
    ['braced-conditionals'],
  );
  assert.deepEqual(
    ruleIdsForLines(['if x:   return 1'], LANGUAGE.python),
    ['braced-conditionals'],
  );
  assert.deepEqual(
    ruleIdsFor('value = if x: return 1', LANGUAGE.python),
    [],
  );
  assert.deepEqual(
    ruleIdsFor('try{}catch{console.error(e);}', LANGUAGE.typescript),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    ruleIdsFor('try{}catch(e){console.error(e)   ;   console.warn(e);}', LANGUAGE.typescript),
    ['explicit-error-handling'],
  );
  for (const source of ['//@ts-ignore', '//   @ts-ignore', '/*@ts-ignore*/']) {
    assert.deepEqual(ruleIdsFor(source), ['suppressed-type-errors'], source);
  }
  for (const [source, language] of [
    ['function   f(temp) {}', LANGUAGE.typescript],
    ['function f (temp) {}', LANGUAGE.typescript],
    ['def   f(temp):', LANGUAGE.python],
    ['def f (temp):', LANGUAGE.python],
    ['fn   f(tmp: i32) {}', LANGUAGE.rust],
    ['fn f (tmp: i32) {}', LANGUAGE.rust],
    ['(temp)=>1', LANGUAGE.typescript],
    ['(temp)   => 1', LANGUAGE.typescript],
  ] as const) {
    assert.deepEqual(ruleIdsFor(source, language), ['clear-names'], source);
  }

  for (const [language, source] of [
    [LANGUAGE.typescript, 'console.log (value);'],
    [LANGUAGE.typescript, 'console.log\t(value);'],
    [LANGUAGE.javascript, 'console.debug   (value);'],
    [LANGUAGE.python, 'breakpoint ()'],
    [LANGUAGE.python, 'breakpoint (   )'],
    [LANGUAGE.go, 'fmt.Println (value)'],
    [LANGUAGE.rust, 'dbg! (value)'],
    [LANGUAGE.php, 'var_dump ($value);'],
    [LANGUAGE.php, 'dd ($value);'],
    [LANGUAGE.php, 'dump ($value);'],
  ] as const) {
    assert.deepEqual(ruleIdsFor(source, language), ['debug-artifacts'], source);
  }

  for (const source of [
    'result = any[];',
    'result = any   [   ];',
    'result = any\t[\t];',
    'result = any [];',
    'result = any [ ];',
    'result = Foo<any>;',
    'result = Foo<any | string>;',
    'result = Foo<Array<any>>;',
    'result = Foo$<any>;',
    'const value = item as   any;',
    'const value = item as\tany;',
    'const value = item satisfies   any;',
    'const value = item keyof   any;',
    'interface Payload{value:any;}',
    'interface   Payload   {   value   :   any ; }',
    'interface Box<T> { value: any; }',
    'interface Box   <T> { value: any; }',
    'interface Box<Type> { value: any; }',
    'interface Box { first: string; second: any; }',
    'const   value: any = 1;',
    'const value : any = 1;',
    'const value   :   any = 1;',
    'const value:any = 1;',
    'let\tvalue:\tany = 1;',
    'var value: any = 1;',
    'function f(value: any) {}',
    'function f(value?: any) {}',
    'function f( value : any ) {}',
    'function f(   value   :   any   ) {}',
    'function f(value:any) {}',
    'function f(...value: any[]) {}',
    'function f():any {}',
    'function f()   :   any {}',
    'function f(): any | string {}',
    'const f = (): any => 1;',
    '  public value: any = 1;',
    'public value: any = 1;',
    '  public value: any;',
    '  public value?: any = 1;',
    '  public value!: any;',
    '  public   readonly   value: any = 1;',
    '  public value : any = 1;',
    '  public value:any = 1;',
    '  public value   :   any = 1;',
    '  static $value: any = 1;',
    '  public handler: () => any = fn;',
    '  public value: { a: any } = obj;',
    'type Obj = { a: string; b: any };',
    'type Arr = [string; any];',
    'type Deep = { inner: { value: any } };',
    'type Generic<T extends string> = any;',
    'type Box<T> = { value: any };',
    'type Box   <Type> = any;',
    'type Alias=any;',
    'type   Alias = { value: any };',
    'type T = Foo.bar + any;',
    'type T = typeof string | any;',
    'result = Foo<Bar, any>;',
    'interface Payload{value: string | any;}',
    'value: any',
    'value: string | any',
    'function f(): string | any {}',
    'type T = ({ a: string; b: any });',
    'type T = { a: any',
    'type T = ({ a: string }) => any;',
    'type T = (string | any);',
    'type T = { a: [string; any] };',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['explicit-any'], source);
  }
  for (const source of [
    'result = left<any> right;',
    'type Safe = typeof   any;',
    'const value: typeof any = x;',
    'const value: typeof   any = x;',
    'type T = { any   : string };',
    'type T = { any\t: string };',
    'type T = Foo. any;',
    'type T = { any?   : string };',
    'type T = { any   ? : string };',
    'type T = { a: string; }; const value = any;',
    'type T = { a: { b: string } }; const value = any;',
    'type T = [string, number]; const value = any;',
    'type T = (string); const value = any;',
    '  import { value as any } from "./x.js";',
    'import   { value as any } from "./x.js";',
  ]) {
    assert.deepEqual(ruleIdsFor(source), [], source);
  }
  for (const source of [
    '  import fake from "./x.js"; const value = import { x as any };',
  ]) {
    assert.deepEqual(ruleIdsFor(source), ['explicit-any'], source);
  }
  for (const source of [
    'it.only(x)',
    'it.only   (x)',
    'test.only(x)',
    'fit(x)',
  ]) {
    assert.deepEqual(
      evaluateAddedLines(
        LANGUAGE.typescript,
        [{ line: 1, text: source }],
        { testFile: true },
      ).map((item) => item.ruleId),
      ['focused-tests'],
      source,
    );
  }
  for (const source of ['unit.only(x)', 'contest.only(x)', 'mit.only(x)']) {
    assert.deepEqual(
      evaluateAddedLines(
        LANGUAGE.typescript,
        [{ line: 1, text: source }],
        { testFile: true },
      ),
      [],
      source,
    );
  }
});

test('reports exact messages and covers contextual edge branches', () => {
  assert.equal(
    ruleIdsForLines(['const helper = 1;'], LANGUAGE.javascript)[0],
    undefined,
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.javascript, [
      { line: 1, text: 'type Alias = any;' },
    ]),
    [],
  );
  const sparse: AddedLine[] = [];
  sparse[1] = { line: 2, text: '// TODO' };
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, sparse).map((item) => [
      item.ruleId,
      item.line,
    ]),
    [['comments', 2]],
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'if (a) return 1;' },
    ])[0]?.message,
    '[braced-conditionals] Wrap the conditional body in braces.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.python, [
      { line: 1, text: 'if x: return 1' },
    ])[0]?.message,
    '[braced-conditionals] Put the suite on its own indented line.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: '// TODO: fix' },
    ])[0]?.message,
    '[comments] Remove stale TODO/FIXME or commented-out code; keep only non-obvious intent.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'console.log(x);' },
    ])[0]?.message,
    '[debug-artifacts] Remove debug output before finishing.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'const temp = 1;' },
    ])[0]?.message,
    "[clear-names] Rename 'temp' to a name that reveals its role.",
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'const value: any = 1;' },
    ])[0]?.message,
    "[explicit-any] Replace 'any' with the type the value actually has; use 'unknown' only when it must be narrowed first.",
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: '// @ts-ignore' },
    ])[0]?.message,
    "[suppressed-type-errors] Replace '@ts-ignore' or '@ts-nocheck' with '@ts-expect-error' and an explanation, or fix the type.",
  );
  assert.equal(
    evaluateAddedLines(
      LANGUAGE.typescript,
      [{ line: 1, text: 'it.only(x)' }],
      { testFile: true },
    )[0]?.message,
    '[focused-tests] Remove .only or a focused test call so the whole suite runs.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'try { work(); } catch (e) {}' },
    ])[0]?.message,
    '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
  );

  for (const [source, addedLine, expected] of [
    ['if (a', 1, []],
    ['if (a)', 1, []],
    ['if (a) { work(); }', 1, []],
    ['if (a) work();\nconst value = 1;', 2, []],
    ['if (a) { work(); } else', 1, []],
    ['if (a) { work(); }\nelse\n  work();', 1, []],
    ['if (a) { work(); } else work();', 1, [['braced-conditionals', 1]]],
  ] as const) {
    assert.deepEqual(
      evaluateContextualChange(
        LANGUAGE.typescript,
        source,
        [{ line: addedLine, text: source.split('\n')[addedLine - 1] ?? '' }],
      ).map((item) => [item.ruleId, item.line]),
      expected,
      source,
    );
  }
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (a) { work(); }',
      [{ line: 1, text: 'if (a) { work(); }' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'const ok = 1;\ntry {\n  work();\n} catch (e) {}',
      [{ line: 4, text: '} catch (e) {}' }],
    ).map((item) => [item.ruleId, item.line, item.message]),
    [
      [
        'explicit-error-handling',
        4,
        '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
      ],
    ],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (a) work();',
      [{ line: 1, text: 'if (a) work();' }],
    ).map((item) => [item.ruleId, item.line, item.message]),
    [
      [
        'braced-conditionals',
        1,
        '[braced-conditionals] Wrap the conditional body in braces.',
      ],
    ],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'except ValueError:\n\n    pass',
      [{ line: 3, text: '    pass' }],
    ).map((item) => [item.ruleId, item.line]),
    [['explicit-error-handling', 3]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'try { work(); }\ncatch (e) {\n}',
      [{ line: 3, text: '}' }],
    ).map((item) => [item.ruleId, item.line]),
    [['explicit-error-handling', 3]],
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'const value = 1;' },
      { line: 2, text: 'if (a) return 1;' },
    ])
      .filter((item) => item.ruleId === 'braced-conditionals')
      .map((item) => item.line),
    [2],
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.typescript, [
      { line: 1, text: 'if (a) { work(); }' },
      { line: 2, text: 'else' },
      { line: 3, text: '  if (b) return 1;' },
    ])
      .filter((item) => item.ruleId === 'braced-conditionals')
      .map((item) => item.line),
    [2],
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.python, [
      { line: 1, text: 'except ValueError: pass' },
    ]).find((item) => item.ruleId === 'explicit-error-handling')?.message,
    '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
  );
  assert.equal(
    evaluateAddedLines(LANGUAGE.python, [
      { line: 1, text: 'except ValueError:' },
      { line: 2, text: '    pass' },
    ]).find((item) => item.ruleId === 'explicit-error-handling')?.message,
    '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
  );
  assert.deepEqual(
    evaluateAddedLines(LANGUAGE.python, [
      { line: 10, text: 'try:\n  work()\nexcept ValueError:\n  pass' },
    ])
      .filter((item) => item.ruleId === 'explicit-error-handling')
      .map((item) => item.line),
    [3],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'try{}catch(e){}',
      [{ line: 1, text: 'try{}catch(e){}' }],
    ).map((item) => item.line),
    [1],
  );
});

test('evaluates contextual conditionals, swallows, python blocks, and test files', () => {
  const tsSource = [
    "import { value } from './dep';",
    'if (value) return 1;',
    'try { work(); } catch (error) {}',
    'if (value) {',
    '  return 2;',
    '}',
  ].join('\n');
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      tsSource,
      [{ line: 2, text: 'if (value) return 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['braced-conditionals', 2]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      tsSource,
      [{ line: 3, text: 'try { work(); } catch (error) {}' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['explicit-error-handling', 3]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      tsSource,
      [{ line: 4, text: 'if (value) {' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      tsSource,
      [{ line: 4, text: 'if (value) {' }],
      { testFile: true },
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      tsSource,
      [],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (value) { work(); }\nelse return 1;',
      [{ line: 2, text: 'else return 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['braced-conditionals', 2]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (value) { work(); }\nelse\n  return 1;',
      [{ line: 3, text: '  return 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['braced-conditionals', 3]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (value) { work(); }\nelse if (ready) return 1;',
      [{ line: 2, text: 'else if (ready) return 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['braced-conditionals', 2]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (value) { work(); } else',
      [{ line: 1, text: 'if (value) { work(); } else' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'if (value) { work(); }\nelse { stop(); }',
      [{ line: 2, text: 'else { stop(); }' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'const value: any = 1;\nif (value) return 1;',
      [{ line: 1, text: 'const value: any = 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['explicit-any', 1]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      "it.only('case', () => {});",
      [{ line: 1, text: "it.only('case', () => {});" }],
      { testFile: true },
    ).map((violation) => violation.ruleId),
    ['focused-tests'],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      "it.only('case', () => {});",
      [{ line: 1, text: "it.only('case', () => {});" }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      '// TODO: update docs',
      [{ line: 1, text: '// TODO: update docs' }],
    ).map((violation) => violation.ruleId),
    ['comments'],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      '// TODO: update docs\r\nconst value: any = 1;',
      [{ line: 2, text: 'const value: any = 1;' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['explicit-any', 2]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.generic,
      'if (a) return 1;\ntry { x(); } catch (e) {}',
      [
        { line: 1, text: 'if (a) return 1;' },
        { line: 2, text: 'try { x(); } catch (e) {}' },
      ],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.go,
      'if err != nil {}',
      [{ line: 1, text: 'if err != nil {}' }],
    ).map((violation) => violation.ruleId),
    ['explicit-error-handling'],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.go,
      'if err != nil {}\nother()',
      [{ line: 2, text: 'other()' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'try { work(); } catch (error) {}\nother()',
      [{ line: 2, text: 'other()' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'try:\n    work()\nexcept ValueError:\n    pass',
      [{ line: 4, text: '    pass' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['explicit-error-handling', 4]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'try:\n    work()\nexcept ValueError:\n    pass',
      [{ line: 3, text: 'except ValueError:' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [['explicit-error-handling', 3]],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'try:\n    work()\nexcept ValueError:\n    pass',
      [{ line: 2, text: '    work()' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'except ValueError: pass',
      [{ line: 1, text: 'except ValueError: pass' }],
    ).map((violation) => [violation.ruleId, violation.line]),
    [
      ['braced-conditionals', 1],
      ['explicit-error-handling', 1],
    ],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.python,
      'except ValueError:\n    raise',
      [{ line: 2, text: '    raise' }],
    ),
    [],
  );
  assert.deepEqual(
    evaluateContextualChange(
      LANGUAGE.typescript,
      'try { work(); } catch (e) { console.error(e); }',
      [{ line: 1, text: 'try { work(); } catch (e) { console.error(e); }' }],
    ).map((violation) => violation.ruleId),
    ['explicit-error-handling'],
  );
});

function ruleIdsFor(
  text: string,
  language: LanguageId = LANGUAGE.typescript,
): readonly RuleId[] {
  return ruleIdsForLines([text], language);
}

function ruleIdsForLines(
  lines: readonly string[],
  language: LanguageId = LANGUAGE.typescript,
): readonly RuleId[] {
  const addedLines: AddedLine[] = lines.map((text, index) => ({
    line: index + 1,
    text,
  }));
  return evaluateAddedLines(language, addedLines).map(
    (violation) => violation.ruleId,
  );
}

function violationsForLines(
  lines: readonly string[],
  language: LanguageId = LANGUAGE.typescript,
  startLine = 7,
) {
  return evaluateAddedLines(
    language,
    lines.map((text, index) => ({
      line: startLine + index,
      text,
    })),
  );
}
