import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_ROOT = join(PACKAGE_ROOT, 'skills');
const LANGUAGES_ROOT = join(
  SKILLS_ROOT,
  'sideroom-guidelines',
  'references',
  'languages',
);
const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXTERNAL_SIDEROOM_NAMES = new Set([
  'sideroom-dsh',
  'sideroom-pi',
  'sideroom-opencode',
]);
const EXPECTED_RULE_COUNT = 20;
const MAX_DESCRIPTION_CHARS = 360;
const MAX_SKILL_LINES = 120;
const MAX_LANGUAGE_GUIDE_LINES = 140;
const HIDDEN_MODEL_SKILLS = new Set([
  'sideroom-guidelines',
  'sideroom-improve-architecture',
]);

const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function check(condition, message) {
  if (!condition) {
    fail(message);
  }
}

function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (match === null) {
    throw new Error('missing YAML frontmatter');
  }
  const yaml = match[1] ?? '';
  const body = match[2] ?? '';
  const frontmatter = {};
  let currentSection;
  for (const line of yaml.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    const nested = /^\s{2,}([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (nested !== null && currentSection !== undefined) {
      const target = frontmatter[currentSection];
      if (typeof target === 'object' && target !== null) {
        target[nested[1]] = parseScalar(nested[2] ?? '');
      }
      continue;
    }
    const top = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (top === null) {
      continue;
    }
    const key = top[1];
    const value = (top[2] ?? '').trim();
    if (value.length === 0) {
      frontmatter[key] = {};
      currentSection = key;
    } else {
      frontmatter[key] = parseScalar(value);
      currentSection = undefined;
    }
  }
  return { frontmatter, body };
}

function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function collectMarkdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMarkdownFiles(fullPath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files;
}

function verifyLinks(filePath, content) {
  const label = relative(PACKAGE_ROOT, filePath);
  const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
  for (const match of content.matchAll(linkPattern)) {
    const rawTarget = (match[1] ?? '').trim();
    if (
      rawTarget === '' ||
      rawTarget.startsWith('#') ||
      rawTarget.startsWith('http://') ||
      rawTarget.startsWith('https://') ||
      rawTarget.startsWith('mailto:')
    ) {
      continue;
    }
    const [targetPath] = rawTarget.split('#');
    if (targetPath === '') {
      continue;
    }
    const resolved = resolve(dirname(filePath), targetPath);
    check(
      existsSync(resolved),
      `${label}: broken relative link "${rawTarget}"`,
    );
  }
}

function verifySkillReferences({ filePath, content, knownSkills }) {
  const label = relative(PACKAGE_ROOT, filePath);
  const referencePattern = /`(sideroom-[a-z0-9-]+)`/g;
  for (const match of content.matchAll(referencePattern)) {
    const target = match[1];
    if (target === undefined || EXTERNAL_SIDEROOM_NAMES.has(target)) {
      continue;
    }
    check(
      knownSkills.has(target),
      `${label}: references unknown skill "${target}"`,
    );
  }
}

function verifyCodeExamples(filePath, content) {
  const label = relative(PACKAGE_ROOT, filePath);
  const blockPattern = /```[^\n]*\n([\s\S]*?)```/g;
  let blockIndex = 0;
  for (const match of content.matchAll(blockPattern)) {
    blockIndex += 1;
    const lines = (match[1] ?? '').split(/\r?\n/);
    const badIndex = lines.findIndex((line) =>
      /^\s*(?:\/\/|#)\s*bad\b/i.test(line),
    );
    const goodIndex = lines.findIndex((line) =>
      /^\s*(?:\/\/|#)\s*good\b/i.test(line),
    );
    if (badIndex === -1 || goodIndex === -1 || goodIndex <= badIndex) {
      continue;
    }
    const badSnippet = lines.slice(badIndex + 1, goodIndex).join('\n').trim();
    const goodSnippet = lines.slice(goodIndex + 1).join('\n').trim();
    check(
      badSnippet !== '',
      `${label} (code block ${String(blockIndex)}): empty bad example`,
    );
    check(
      goodSnippet !== '',
      `${label} (code block ${String(blockIndex)}): empty good example`,
    );
    check(
      badSnippet !== goodSnippet,
      `${label} (code block ${String(blockIndex)}): bad and good examples are identical`,
    );
  }
}

function verifyLanguageGuides() {
  if (!existsSync(LANGUAGES_ROOT)) {
    fail('skills/sideroom-guidelines/references/languages is missing');
    return;
  }
  const guides = collectMarkdownFiles(LANGUAGES_ROOT).sort();
  check(guides.length > 0, 'no language guides found');
  for (const guidePath of guides) {
    const label = relative(PACKAGE_ROOT, guidePath);
    const content = readFileSync(guidePath, 'utf8');
    const lineCount = content.split(/\r?\n/).length;
    check(
      /^## Language-specific idioms$/m.test(content),
      `${label}: missing "## Language-specific idioms" heading`,
    );
    check(
      lineCount <= MAX_LANGUAGE_GUIDE_LINES,
      `${label}: expected compact language delta (<= ${String(MAX_LANGUAGE_GUIDE_LINES)} lines, found ${String(lineCount)})`,
    );
    verifyCodeExamples(guidePath, content);
  }
  notes.push(`${String(guides.length)} compact language guides verified`);
}

function verifyOpenCodeAlignment({ skillName, frontmatter, body, label }) {
  check(
    !/DeepSeek Harness/i.test(body),
    `${label}: must not reference DeepSeek Harness in sideroom-opencode`,
  );
  check(
    !/\.dsh\/sideroom\//i.test(body),
    `${label}: must not reference .dsh/sideroom/ in sideroom-opencode`,
  );
  check(
    !/\bask_user_question\b/.test(body),
    `${label}: must use sideroom_ask instead of ask_user_question`,
  );
  if (skillName === 'sideroom-guidelines') {
    check(
      frontmatter['disable-model-invocation'] === true,
      `${label}: sideroom-guidelines must set disable-model-invocation: true`,
    );
    for (let number = 1; number <= EXPECTED_RULE_COUNT; number += 1) {
      const rulePattern = new RegExp(`^${String(number)}\\.\\s+\\*\\*`, 'm');
      check(
        rulePattern.test(body),
        `${label}: missing canonical rule ${String(number)}`,
      );
    }
  }
  if (skillName === 'sideroom-improve-architecture') {
    check(
      frontmatter['disable-model-invocation'] === true,
      `${label}: sideroom-improve-architecture must set disable-model-invocation: true`,
    );
  }
  if (skillName === 'sideroom-grill') {
    check(
      /\bsideroom_ask\b/.test(body),
      `${label}: must reference sideroom_ask`,
    );
  }
}

function verifySkills() {
  if (!existsSync(SKILLS_ROOT)) {
    fail('skills directory is missing');
    return;
  }
  const directories = readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  check(directories.length > 0, 'skills contains no skill directories');
  const knownSkills = new Set(directories);

  for (const directoryName of directories) {
    const skillDirectory = join(SKILLS_ROOT, directoryName);
    const skillFile = join(skillDirectory, 'SKILL.md');
    const label = relative(PACKAGE_ROOT, skillFile);
    if (!existsSync(skillFile)) {
      fail(`${label}: missing SKILL.md`);
      continue;
    }
    const raw = readFileSync(skillFile, 'utf8');
    let parsed;
    try {
      parsed = parseFrontmatter(raw);
    } catch (error) {
      fail(
        `${label}: invalid frontmatter (${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }
    const frontmatter = parsed.frontmatter;
    const body = parsed.body.trim();
    check(
      typeof frontmatter.name === 'string' && KEBAB_CASE.test(frontmatter.name),
      `${label}: frontmatter "name" must be valid kebab-case`,
    );
    check(
      frontmatter.name === directoryName,
      `${label}: frontmatter "name" (${String(frontmatter.name)}) must match directory "${directoryName}"`,
    );
    check(
      typeof frontmatter.description === 'string' &&
      frontmatter.description.trim() !== '',
      `${label}: frontmatter "description" must be a non-empty string`,
    );
    if (typeof frontmatter.description === 'string') {
      const description = frontmatter.description.trim();
      const descriptionLength = description.length;
      check(
        descriptionLength <= MAX_DESCRIPTION_CHARS,
        `${label}: frontmatter "description" must be <= ${String(MAX_DESCRIPTION_CHARS)} chars (found ${String(descriptionLength)})`,
      );
      check(
        !/[<>]/.test(description),
        `${label}: frontmatter "description" must not contain raw "<" or ">" (OpenCode embeds descriptions into XML without escaping)`,
      );
      if (frontmatter['disable-model-invocation'] !== true) {
        check(
          /\bUse\b[^.]*\bwhen\b/i.test(description),
          `${label}: auto-invocable skill description must include an explicit "Use ... when" trigger clause for OpenCode's skill tool`,
        );
        for (const hiddenSkill of HIDDEN_MODEL_SKILLS) {
          const directUsePattern = new RegExp(`\\buse\\s+${hiddenSkill}\\b`, 'i');
          check(
            !directUsePattern.test(description),
            `${label}: auto-invocable skill description must not instruct the model to "use ${hiddenSkill}" (reference @${hiddenSkill} as user-invoked instead)`,
          );
        }
      }
    }
    check(
      frontmatter.whenToUse === undefined,
      `${label}: put activation triggers and exclusion boundaries in "description" instead of "whenToUse" (OpenCode v2 only exposes "description")`,
    );
    const skillLineCount = raw.split(/\r?\n/).length;
    check(
      skillLineCount <= MAX_SKILL_LINES,
      `${label}: expected compact skill (<= ${String(MAX_SKILL_LINES)} lines, found ${String(skillLineCount)})`,
    );
    check(
      typeof frontmatter.license === 'string' &&
      frontmatter.license.trim() !== '',
      `${label}: frontmatter "license" must be a non-empty string`,
    );
    const metadata = frontmatter.metadata;
    check(
      typeof metadata === 'object' &&
      metadata !== null &&
      typeof metadata.author === 'string' &&
      metadata.author.trim() !== '',
      `${label}: frontmatter "metadata.author" must be a non-empty string`,
    );
    check(body !== '', `${label}: skill body must not be empty`);
    verifyOpenCodeAlignment({
      skillName: directoryName,
      frontmatter,
      body,
      label,
    });

    for (const markdownPath of collectMarkdownFiles(skillDirectory)) {
      const content = readFileSync(markdownPath, 'utf8');
      verifyLinks(markdownPath, content);
      verifySkillReferences({
        filePath: markdownPath,
        content,
        knownSkills,
      });
    }
  }
  notes.push(`${String(directories.length)} packaged skills verified`);
}

verifySkills();
verifyLanguageGuides();

if (failures.length > 0) {
  console.error('check-skills: packaged skills failed validation:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}
console.log('check-skills: packaged skills are valid');
for (const note of notes) {
  console.log(`  ${note}`);
}
