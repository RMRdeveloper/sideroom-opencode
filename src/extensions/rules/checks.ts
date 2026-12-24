import {
  LANGUAGE,
  type LanguageId,
} from '../../shared/language.ts';
import {
  RULE_SEVERITY,
  type RuleId,
  supportsBracedConditionals,
  supportsExplicitAny,
} from './catalog.ts';
import { maskNonCode } from './lexer.ts';
import {
  addedLineInSpan,
  closingParenthesisOffset,
  indentationWidth,
  lineForOffset,
  nextCodeOffset,
  startsWithWord,
} from './offsets.ts';
import type { AddedLine } from '../../shared/added-lines.ts';
import type { RuleViolation } from './model.ts';

const BANNED_ALTERNATION = 'arr|info|obj|temp|tmp|val|x';
const CONTROL_HEADER = /\b(?:if|else\s+if|for|while)\s*\(/g;
const ELSE_KEYWORD = /\belse\b/g;
const PYTHON_INLINE_SUITE =
  /^\s*(?:if|elif|else|for|while|with|try|except|finally|def|class)\b.*:\s*(?:return|pass|raise|break|continue|yield|assert|del|import|from|global|nonlocal|print|await|lambda)\b/;

const EMPTY_CATCH =
  /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)?\}/g;
const SWALLOW_RETURN =
  /\bcatch\s*(?:\([^)]*\))?\s*\{\s*return(?:\s+(?:null|undefined|false|0|void\s+0))?\s*;?\s*\}/g;
const PROMISE_SWALLOW =
  /\.catch\(\s*(?:\(\s*\w*\s*\)\s*=>|\(\s*\)\s*=>)\s*(?:\{\s*\}|null|undefined|false)\s*\)/g;
const LOG_ONLY_CATCH =
  /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:console\.(?:log|debug|info|warn|error)\([^)]*\)\s*;?\s*)+\}/g;
const GO_EMPTY_ERR = /\bif\s+err\s*!=\s*nil\s*\{\s*\}/g;
const GO_DISCARD_ERR = /\bif\s+err\s*!=\s*nil\s*\{\s*_\s*=\s*err\s*;?\s*\}/g;
const RUST_DISCARD_BINDING = /^[ \t]*let\s+_\s*=/gm;
const RUST_DISCARD_OK =
  /^[ \t]*(?!let\b|return\b|const\b|static\b)[^=\n]*\.ok\(\)\s*;\s*$/gm;
const PYTHON_SWALLOW_STATEMENT = /^(?:pass|\.\.\.|continue|return\s+None)\s*$/;

const TODO_COMMENT = /(?:\/\/|#|\/\*)\s*(?:TODO|FIXME|XXX|HACK)\b/i;
const COMMENTED_CODE =
  /^\s*(?:\/\/|#)\s*(?:if|for|while|return|const|let|var|function|class|def|import|from|print|console|await|async)\b/;
const CODE_LIKE_COMMENT = /^\s*(?:\/\/|#).*[;{}]\s*$/;

const DEBUG_PATTERNS_BY_LANGUAGE: Readonly<
  Partial<Record<LanguageId, readonly RegExp[]>>
> = {
  [LANGUAGE.typescript]: [
    /\bconsole\.(?:log|debug|trace)\s*\(/,
    /\bdebugger\b/,
  ],
  [LANGUAGE.javascript]: [
    /\bconsole\.(?:log|debug|trace)\s*\(/,
    /\bdebugger\b/,
  ],
  [LANGUAGE.python]: [/^\s*print\s*\(/, /\bbreakpoint\s*\(\s*\)/],
  [LANGUAGE.go]: [/\bfmt\.Print(?:ln|f)?\s*\(/],
  [LANGUAGE.rust]: [/\bdbg!\s*\(/],
  [LANGUAGE.java]: [/\bSystem\.out\.print/],
  [LANGUAGE.php]: [/\bvar_dump\s*\(/, /\bdd\s*\(/, /\bdump\s*\(/],
};

const EXPLICIT_ANY_PATTERNS: readonly RegExp[] = [
  /\bas\s+any\b/,
  /\b(?:keyof|satisfies)\s+any\b/,
  /\bany\s*\[\s*\]/,
  /\b[$\w]+<[^<>\n]*\bany\b[^<>\n]*>(?!\s*[$\w])/,
  /\binterface\s+[$\w]+(?:\s*<[^;{\n]*>)?\s*\{[^}\n]*:\s*[^;}\n]*\bany\b/,
  /\b(?:const|let|var)\s+[$\w]+\s*:\s*(?:(?:=>)|[^;=\n])*\bany\b/,
  /(?:^|[(,])\s*(?:\.\.\.)?[$\w]+\??\s*:\s*(?:(?:=>)|[^;=\n])*\bany\b/,
  /\)\s*:\s*(?:(?:=>)|[^;={\n])*\bany\b/,
  /^\s*(?:(?:public|private|protected|readonly|static|declare|abstract)\s+)*[$\w]+[?!]?\s*:\s*(?:(?:=>)|[^;,=\n])*\bany\b[^;=\n]*(?:;|=)/,
];

const SUPPRESSED_TYPE_ERRORS =
  /(?:^|\s)(?:\/\/|\/\*)\s*@ts-(?:ignore|nocheck)\b/;

const FOCUSED_TEST =
  /(?:^|[^\w.$])(?:it|test|describe|context|suite)\.only\s*\(|(?:^|[^\w.$])(?:fit|fdescribe|fcontext)\s*\(/;

const TYPE_ALIAS = /\btype\s+[$\w]+(?:\s*<[^;=]*>)?\s*=/g;
const ANY_TOKEN = /\bany\b/g;

const FUNCTION_PARAMS: readonly RegExp[] = [
  /\bfunction\s+\w*\s*\(([^()]*)\)/g,
  /\bdef\s+\w+\s*\(([^()]*)\)/g,
  /\bfn\s+\w+\s*\(([^()]*)\)/g,
  /\(([^()]*)\)\s*=>/g,
];

export function evaluateAddedLines(
  language: LanguageId,
  lines: readonly AddedLine[],
  options: {
    readonly structural?: boolean;
    readonly testFile?: boolean;
  } = {},
): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const joined = lines.map((added) => added.text).join('\n');
  const code = maskNonCode(joined, language);
  const includeStructural = options.structural !== false;
  const includeFocusedTests = options.testFile === true;
  const codeLines = code.split('\n');
  const usesBracedConditionals = supportsBracedConditionals(language);
  const usesExplicitAny = supportsExplicitAny(language);
  const commentLines = maskNonCode(joined, language, {
    keepComments: true,
  }).split('\n');

  if (includeStructural && usesBracedConditionals) {
    collectBracedConditionals(code, lines, violations);
  }
  if (usesExplicitAny) {
    collectTypeAliasAny(code, lines, violations);
  }

  for (let index = 0; index < lines.length; index += 1) {
    const added = lines[index];
    if (added === undefined) {
      continue;
    }
    const codeLine: AddedLine = {
      line: added.line,
      text: codeLines[index] ?? '',
    };
    const commentLine: AddedLine = {
      line: added.line,
      text: commentLines[index] ?? '',
    };
    if (language === LANGUAGE.python) {
      collectPythonSuite(codeLine, violations);
    }
    if (usesExplicitAny) {
      collectExplicitAny(codeLine, violations);
      collectSuppressedTypeErrors(commentLine, violations);
    }
    collectClearNames(codeLine, violations);
    collectComments(commentLine, violations);
    collectDebugArtifacts(language, codeLine, violations);
    if (includeFocusedTests) {
      collectFocusedTests(codeLine, violations);
    }
  }

  if (includeStructural) {
    collectErrorHandling(language, joined, code, lines, violations);
  }
  return dedupe(violations);
}

export function evaluateContextualChange(
  language: LanguageId,
  source: string,
  added: readonly AddedLine[],
  options: { readonly testFile?: boolean } = {},
): RuleViolation[] {
  const normalizedSource = source.replaceAll('\r\n', '\n');
  const addedLineNumbers = new Set(added.map((line) => line.line));
  const masked = maskNonCode(normalizedSource, language);
  const commented = maskNonCode(normalizedSource, language, {
    keepComments: true,
  });
  const commentLines = commented.split('\n');
  const contextualAdded = added.map((line) => ({
    line: line.line,
    text: commentLines[line.line - 1] ?? '',
  }));
  return dedupe([
    ...evaluateAddedLines(language, contextualAdded, {
      structural: false,
      testFile: options.testFile,
    }),
    ...structuralFindings(language, normalizedSource, masked, addedLineNumbers),
  ]);
}

function structuralFindings(
  language: LanguageId,
  rawSource: string,
  code: string,
  addedLineNumbers: ReadonlySet<number>,
): RuleViolation[] {
  const violations: RuleViolation[] = [];
  if (supportsBracedConditionals(language)) {
    collectContextualConditionals(code, addedLineNumbers, violations);
  }
  collectContextualSwallow(
    language,
    rawSource,
    code,
    addedLineNumbers,
    violations,
  );
  return violations;
}

function collectContextualConditionals(
  code: string,
  addedLineNumbers: ReadonlySet<number>,
  violations: RuleViolation[],
): void {
  const controlMatcher = new RegExp(
    CONTROL_HEADER.source,
    CONTROL_HEADER.flags,
  );
  for (const match of code.matchAll(controlMatcher)) {
    const matchOffset = match.index ?? 0;
    const openingOffset = code.indexOf('(', matchOffset);
    if (openingOffset < 0) {
      continue;
    }
    const closingOffset = closingParenthesisOffset(code, openingOffset);
    if (closingOffset === undefined) {
      continue;
    }
    const bodyOffset = nextCodeOffset(code, closingOffset + 1);
    if (bodyOffset === undefined || code[bodyOffset] === '{') {
      continue;
    }
    const line = addedLineInSpan(
      code,
      addedLineNumbers,
      matchOffset,
      bodyOffset,
    );
    if (line === undefined) {
      continue;
    }
    violations.push(
      violation(
        'braced-conditionals',
        '[braced-conditionals] Wrap the conditional body in braces.',
        line,
      ),
    );
  }

  const elseMatcher = new RegExp(ELSE_KEYWORD.source, ELSE_KEYWORD.flags);
  for (const match of code.matchAll(elseMatcher)) {
    const matchOffset = match.index ?? 0;
    const bodyOffset = nextCodeOffset(code, matchOffset + match[0].length);
    if (
      bodyOffset === undefined ||
      code[bodyOffset] === '{' ||
      startsWithWord(code, bodyOffset, 'if')
    ) {
      continue;
    }
    const line = addedLineInSpan(
      code,
      addedLineNumbers,
      matchOffset,
      bodyOffset,
    );
    if (line === undefined) {
      continue;
    }
    violations.push(
      violation(
        'braced-conditionals',
        '[braced-conditionals] Wrap the conditional body in braces.',
        line,
      ),
    );
  }
}

function collectContextualSwallow(
  language: LanguageId,
  rawSource: string,
  code: string,
  addedLineNumbers: ReadonlySet<number>,
  violations: RuleViolation[],
): void {
  if (language === LANGUAGE.python) {
    collectPythonSwallowLines(
      rawSource.split('\n'),
      code.split('\n'),
      (lineNumber) => addedLineNumbers.has(lineNumber),
      violations,
    );
    return;
  }
  const patterns = swallowPatterns(language);
  for (const pattern of patterns) {
    const matcher = new RegExp(pattern.source, pattern.flags);
    for (const match of code.matchAll(matcher)) {
      const start = match.index ?? 0;
      const line = addedLineInSpan(
        code,
        addedLineNumbers,
        start,
        start + match[0].length,
      );
      if (line === undefined) {
        continue;
      }
      violations.push(
        violation(
          'explicit-error-handling',
          '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
          line,
        ),
      );
    }
  }
}

function swallowPatterns(language: LanguageId): readonly RegExp[] {
  if (language === LANGUAGE.generic || language === LANGUAGE.python) {
    return [];
  }
  if (language === LANGUAGE.go) {
    return [GO_EMPTY_ERR, GO_DISCARD_ERR];
  }
  if (language === LANGUAGE.rust) {
    return [RUST_DISCARD_BINDING, RUST_DISCARD_OK];
  }
  return [EMPTY_CATCH, SWALLOW_RETURN, PROMISE_SWALLOW, LOG_ONLY_CATCH];
}

function collectPythonSwallowLines(
  rawLines: readonly string[],
  maskedLines: readonly string[],
  includeLine: (lineNumber: number) => boolean,
  violations: RuleViolation[],
): void {
  for (let index = 0; index < rawLines.length; index += 1) {
    const code = (maskedLines[index] ?? '').trim();
    const header = /^except\b[^:]*:(.*)$/.exec(code);
    if (header === null) {
      continue;
    }
    const inline = (header[1] ?? '').trim();
    if (inline.length > 0) {
      if (PYTHON_SWALLOW_STATEMENT.test(inline) && includeLine(index + 1)) {
        violations.push(
          violation(
            'explicit-error-handling',
            '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
            index + 1,
          ),
        );
      }
      continue;
    }
    const block = pythonIndentedBlock(rawLines, maskedLines, index);
    if (
      block.statements.length === 0 ||
      block.statements.every((statement) =>
        PYTHON_SWALLOW_STATEMENT.test(statement),
      )
    ) {
      let flaggedLine: number | undefined;
      for (let line = index + 1; line <= block.endLine; line += 1) {
        if (includeLine(line)) {
          flaggedLine = line;
          break;
        }
      }
      if (flaggedLine !== undefined) {
        violations.push(
          violation(
            'explicit-error-handling',
            '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
            flaggedLine,
          ),
        );
      }
    }
  }
}

function pythonIndentedBlock(
  rawLines: readonly string[],
  maskedLines: readonly string[],
  headerIndex: number,
): { readonly statements: readonly string[]; readonly endLine: number } {
  const headerIndent = indentationWidth(rawLines[headerIndex] ?? '');
  const statements: string[] = [];
  let endLine = headerIndex + 1;
  for (let index = headerIndex + 1; index < rawLines.length; index += 1) {
    const masked = (maskedLines[index] ?? '').trim();
    if (masked.length === 0) {
      continue;
    }
    if (indentationWidth(rawLines[index] ?? '') <= headerIndent) {
      break;
    }
    statements.push(masked);
    endLine = index + 1;
  }
  return { statements, endLine };
}

function violation(
  ruleId: RuleId,
  message: string,
  line: number,
): RuleViolation {
  return { ruleId, severity: RULE_SEVERITY[ruleId], message, line };
}

function collectBracedConditionals(
  code: string,
  lines: readonly AddedLine[],
  violations: RuleViolation[],
): void {
  const controlMatcher = new RegExp(
    CONTROL_HEADER.source,
    CONTROL_HEADER.flags,
  );
  const controlMatches = code.matchAll(controlMatcher);
  for (const match of controlMatches) {
    const matchOffset = match.index ?? 0;
    const openingOffset = code.indexOf('(', matchOffset);
    if (openingOffset < 0) {
      continue;
    }
    const closingOffset = closingParenthesisOffset(code, openingOffset);
    if (closingOffset === undefined) {
      continue;
    }
    const bodyOffset = nextCodeOffset(code, closingOffset + 1);
    if (bodyOffset === undefined) {
      continue;
    }
    const hasBlockBody = code[bodyOffset] === '{';
    if (hasBlockBody) {
      continue;
    }
    violations.push(
      violation(
        'braced-conditionals',
        '[braced-conditionals] Wrap the conditional body in braces.',
        lineForOffset(code, lines, matchOffset),
      ),
    );
  }

  const elseMatcher = new RegExp(ELSE_KEYWORD.source, ELSE_KEYWORD.flags);
  const elseMatches = code.matchAll(elseMatcher);
  for (const match of elseMatches) {
    const matchOffset = match.index ?? 0;
    const bodyOffset = nextCodeOffset(code, matchOffset + match[0].length);
    if (bodyOffset === undefined) {
      continue;
    }
    const hasBlockBody = code[bodyOffset] === '{';
    const hasNestedIf = startsWithWord(code, bodyOffset, 'if');
    if (hasBlockBody || hasNestedIf) {
      continue;
    }
    violations.push(
      violation(
        'braced-conditionals',
        '[braced-conditionals] Wrap the conditional body in braces.',
        lineForOffset(code, lines, matchOffset),
      ),
    );
  }
}

function collectPythonSuite(
  added: AddedLine,
  violations: RuleViolation[],
): void {
  if (PYTHON_INLINE_SUITE.test(added.text)) {
    violations.push(
      violation(
        'braced-conditionals',
        '[braced-conditionals] Put the suite on its own indented line.',
        added.line,
      ),
    );
  }
}

function collectErrorHandling(
  language: LanguageId,
  joinedRaw: string,
  code: string,
  lines: readonly AddedLine[],
  violations: RuleViolation[],
): void {
  if (language === LANGUAGE.python) {
    const pythonViolations: RuleViolation[] = [];
    collectPythonSwallowLines(
      joinedRaw.split('\n'),
      code.split('\n'),
      () => true,
      pythonViolations,
    );
    for (const found of pythonViolations) {
      const mappedLine = lines[found.line - 1]?.line ?? found.line;
      violations.push({ ...found, line: mappedLine });
    }
    return;
  }
  for (const pattern of swallowPatterns(language)) {
    collectPattern(pattern, code, lines, violations);
  }
}

function collectPattern(
  pattern: RegExp,
  joined: string,
  lines: readonly AddedLine[],
  violations: RuleViolation[],
): void {
  const matcher = new RegExp(pattern.source, pattern.flags);
  for (const match of joined.matchAll(matcher)) {
    const offset = match.index ?? 0;
    violations.push(
      violation(
        'explicit-error-handling',
        '[explicit-error-handling] Do not swallow errors; rethrow with context or let them propagate.',
        lineForOffset(joined, lines, offset),
      ),
    );
  }
}

function collectClearNames(
  added: AddedLine,
  violations: RuleViolation[],
): void {
  const declaration = new RegExp(
    `\\b(?:const|let|var|val|auto|final)\\s+(${BANNED_ALTERNATION})\\b`,
  );
  const assignment = new RegExp(`^\\s*(${BANNED_ALTERNATION})\\s*(?::=|=)`);
  const match = declaration.exec(added.text) ?? assignment.exec(added.text);
  if (match !== null) {
    pushClearName(added.line, match[1], violations);
    return;
  }

  for (const pattern of FUNCTION_PARAMS) {
    const params = new RegExp(pattern.source, pattern.flags);
    for (const paramMatch of added.text.matchAll(params)) {
      const banned = new RegExp(`\\b(${BANNED_ALTERNATION})\\b`).exec(
        paramMatch[1] ?? '',
      );
      if (banned !== null) {
        pushClearName(added.line, banned[1], violations);
        return;
      }
    }
  }
}

function pushClearName(
  line: number,
  name: string | undefined,
  violations: RuleViolation[],
): void {
  const label = name ?? 'identifier';
  violations.push(
    violation(
      'clear-names',
      `[clear-names] Rename '${label}' to a name that reveals its role.`,
      line,
    ),
  );
}

function collectComments(
  commentLine: AddedLine,
  violations: RuleViolation[],
): void {
  if (
    TODO_COMMENT.test(commentLine.text) ||
    COMMENTED_CODE.test(commentLine.text) ||
    CODE_LIKE_COMMENT.test(commentLine.text)
  ) {
    violations.push(
      violation(
        'comments',
        '[comments] Remove stale TODO/FIXME or commented-out code; keep only non-obvious intent.',
        commentLine.line,
      ),
    );
  }
}

function collectDebugArtifacts(
  language: LanguageId,
  added: AddedLine,
  violations: RuleViolation[],
): void {
  const patterns = DEBUG_PATTERNS_BY_LANGUAGE[language];
  if (patterns === undefined) {
    return;
  }
  if (patterns.some((pattern) => pattern.test(added.text))) {
    violations.push(
      violation(
        'debug-artifacts',
        '[debug-artifacts] Remove debug output before finishing.',
        added.line,
      ),
    );
  }
}

function collectFocusedTests(
  added: AddedLine,
  violations: RuleViolation[],
): void {
  if (!FOCUSED_TEST.test(added.text)) {
    return;
  }
  violations.push(
    violation(
      'focused-tests',
      '[focused-tests] Remove .only or a focused test call so the whole suite runs.',
      added.line,
    ),
  );
}

function collectExplicitAny(
  codeLine: AddedLine,
  violations: RuleViolation[],
): void {
  const typeCode = codeLine.text
    .replaceAll(/\btypeof\s+any\b/g, (match) => ' '.repeat(match.length))
    .replaceAll(/^\s*(?:import|export)\s*\{[^}]*\}/g, (match) =>
      ' '.repeat(match.length),
    );
  if (EXPLICIT_ANY_PATTERNS.some((pattern) => pattern.test(typeCode))) {
    violations.push(
      violation(
        'explicit-any',
        "[explicit-any] Replace 'any' with the type the value actually has; use 'unknown' only when it must be narrowed first.",
        codeLine.line,
      ),
    );
  }
}

function collectTypeAliasAny(
  code: string,
  lines: readonly AddedLine[],
  violations: RuleViolation[],
): void {
  const aliases = code.matchAll(
    new RegExp(TYPE_ALIAS.source, TYPE_ALIAS.flags),
  );
  for (const alias of aliases) {
    const bodyOffset = (alias.index ?? 0) + alias[0].length;
    const endOffset = typeAliasEndOffset(code, bodyOffset);
    const body = code.slice(bodyOffset, endOffset);
    for (const anyMatch of body.matchAll(
      new RegExp(ANY_TOKEN.source, ANY_TOKEN.flags),
    )) {
      const anyOffset = bodyOffset + (anyMatch.index ?? 0);
      if (isValueLevelAnyInType(code, anyOffset)) {
        continue;
      }
      violations.push(
        violation(
          'explicit-any',
          "[explicit-any] Replace 'any' with the type the value actually has; use 'unknown' only when it must be narrowed first.",
          lineForOffset(code, lines, anyOffset),
        ),
      );
    }
  }
}

function typeAliasEndOffset(code: string, bodyOffset: number): number {
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenthesisDepth = 0;
  for (let index = bodyOffset; index < code.length; index += 1) {
    const character = code[index];
    if (character === '{') {
      braceDepth += 1;
      continue;
    }
    if (character === '}') {
      braceDepth -= 1;
      continue;
    }
    if (character === '[') {
      bracketDepth += 1;
      continue;
    }
    if (character === ']') {
      bracketDepth -= 1;
      continue;
    }
    if (character === '(') {
      parenthesisDepth += 1;
      continue;
    }
    if (character === ')') {
      parenthesisDepth -= 1;
      continue;
    }
    if (
      character === ';' &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      parenthesisDepth === 0
    ) {
      return index;
    }
  }
  return code.length;
}

function isValueLevelAnyInType(code: string, anyOffset: number): boolean {
  const prefix = code.slice(0, anyOffset);
  if (/\btypeof\s*$/.test(prefix) || /\.\s*$/.test(prefix)) {
    return true;
  }
  const suffix = code.slice(anyOffset + 'any'.length);
  return /^\s*\??\s*(?::|\()/.test(suffix);
}

function collectSuppressedTypeErrors(
  commentLine: AddedLine,
  violations: RuleViolation[],
): void {
  if (!SUPPRESSED_TYPE_ERRORS.test(commentLine.text)) {
    return;
  }
  violations.push(
    violation(
      'suppressed-type-errors',
      "[suppressed-type-errors] Replace '@ts-ignore' or '@ts-nocheck' with '@ts-expect-error' and an explanation, or fix the type.",
      commentLine.line,
    ),
  );
}

function dedupe(violations: readonly RuleViolation[]): RuleViolation[] {
  const seen = new Set<string>();
  const deduped: RuleViolation[] = [];
  for (const item of violations) {
    const key = `${item.ruleId}:${String(item.line)}:${item.message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}
