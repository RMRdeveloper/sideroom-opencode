import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Skill } from '@opencode/schema/skill';

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const BLOCK_SCALAR_PATTERN = /^([>|])([+-]?)$/;

export function parseSkillFile(filePath: string): Skill.Info | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  const raw = readFileSync(filePath, 'utf8');
  const parsed = parseFrontmatter(raw);
  if (parsed === undefined) {
    return undefined;
  }
  const folderName =
    basename(filePath) === 'SKILL.md'
      ? basename(dirname(filePath))
      : basename(filePath).replace(/\.md$/u, '');
  const name =
    typeof parsed.frontmatter.name === 'string'
    && parsed.frontmatter.name.trim().length > 0
      ? parsed.frontmatter.name.trim()
      : folderName;
  const description =
    typeof parsed.frontmatter.description === 'string'
    && parsed.frontmatter.description.trim().length > 0
      ? parsed.frontmatter.description.trim()
      : undefined;
  const disableAuto = parsed.frontmatter['disable-model-invocation'] === true;
  const body = parsed.body.trim();
  if (body.length === 0) {
    return undefined;
  }
  return {
    id: folderName as Skill.ID,
    name: name as Skill.Name,
    description,
    autoinvoke: !disableAuto,
    path: filePath as Skill.Info['path'],
    content: body,
  };
}

export function loadSkillsFromDirectory(
  directory: string,
): readonly Skill.Info[] {
  if (!existsSync(directory)) {
    return [];
  }
  const entries = readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name),
  );
  const loaded: Skill.Info[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const skillPath = join(directory, entry.name, 'SKILL.md');
    const skill = parseSkillFile(skillPath);
    if (skill !== undefined) {
      loaded.push(skill);
    }
  }
  return loaded;
}

function parseFrontmatter(raw: string): {
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
} | undefined {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (match === null) {
    return undefined;
  }
  const lines = (match[1] ?? '').split(/\r?\n/);
  const body = match[2] ?? '';
  const frontmatter: Record<string, unknown> = {};
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }
    const top = /^([a-zA-Z0-9_/-]+):\s*(.*)$/.exec(line);
    if (top === null) {
      index += 1;
      continue;
    }
    const key = top[1];
    const valueText = (top[2] ?? '').trim();
    if (key === undefined) {
      index += 1;
      continue;
    }
    if (valueText.length === 0) {
      const nested: Record<string, unknown> = {};
      index += 1;
      while (index < lines.length) {
        const child = lines[index] ?? '';
        if (child.trim().length === 0) {
          index += 1;
          continue;
        }
        const nestedMatch = /^\s+([a-zA-Z0-9_-]+):\s*(.*)$/.exec(child);
        if (nestedMatch === null) {
          break;
        }
        const nestedKey = nestedMatch[1];
        if (nestedKey !== undefined) {
          nested[nestedKey] = parseScalar(nestedMatch[2] ?? '');
        }
        index += 1;
      }
      frontmatter[key] = nested;
      continue;
    }
    if (BLOCK_SCALAR_PATTERN.test(valueText)) {
      const block = parseBlockScalar(lines, index + 1, valueText);
      frontmatter[key] = block.value;
      index = block.nextIndex;
      continue;
    }
    frontmatter[key] = parseScalar(valueText);
    index += 1;
  }
  return { frontmatter, body };
}

function parseBlockScalar(
  lines: readonly string[],
  startIndex: number,
  header: string,
): { readonly value: string; readonly nextIndex: number } {
  const collected: string[] = [];
  let index = startIndex;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().length > 0 && !/^\s/.test(line)) {
      break;
    }
    collected.push(line);
    index += 1;
  }
  const nonEmpty = collected.filter((line) => line.trim().length > 0);
  const indent =
    nonEmpty.length === 0
      ? 0
      : Math.min(
        ...nonEmpty.map((line) => /^\s*/.exec(line)?.[0].length ?? 0),
      );
  const stripped = collected.map((line) => line.slice(indent));
  while (stripped.length > 0 && (stripped.at(-1) ?? '').trim().length === 0) {
    stripped.pop();
  }
  const style = header.startsWith('>') ? 'folded' : 'literal';
  const joined = stripped.join('\n');
  const value =
    style === 'folded'
      ? joined.replace(/\n+/g, ' ').trim()
      : header.endsWith('-')
        ? joined.replace(/\n+$/, '')
        : joined;
  return { value, nextIndex: index };
}

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  if (
    trimmed.length >= 2
    && trimmed.startsWith('"')
    && trimmed.endsWith('"')
  ) {
    return trimmed
      .slice(1, -1)
      .replaceAll('\\"', '"')
      .replaceAll('\\\\', '\\');
  }
  if (
    trimmed.length >= 2
    && trimmed.startsWith("'")
    && trimmed.endsWith("'")
  ) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
}
