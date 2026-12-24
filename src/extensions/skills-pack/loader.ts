import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Skill } from '@opencode/schema/skill';

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseSkillFile(filePath: string): Skill.Info | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  const raw = readFileSync(filePath, 'utf8');
  const parsed = parseFrontmatter(raw);
  const fallbackName = basename(dirname(filePath));
  const name =
    typeof parsed.frontmatter.name === 'string' &&
    parsed.frontmatter.name.trim().length > 0
      ? parsed.frontmatter.name.trim()
      : fallbackName;
  const description =
    typeof parsed.frontmatter.description === 'string' &&
    parsed.frontmatter.description.trim().length > 0
      ? parsed.frontmatter.description.trim()
      : undefined;
  const disableAuto = parsed.frontmatter['disable-model-invocation'] === true;
  const body = parsed.body.trim();
  if (body.length === 0) {
    return undefined;
  }
  return {
    id: name as Skill.ID,
    name: name as Skill.Name,
    description,
    autoinvoke: !disableAuto,
    path: filePath as Skill.Info['path'],
    content: raw,
  };
}

export function loadSkillsFromDirectory(directory: string): readonly Skill.Info[] {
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
} {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (match === null) {
    return { frontmatter: {}, body: raw };
  }
  const yaml = match[1] ?? '';
  const body = match[2] ?? '';
  const frontmatter: Record<string, unknown> = {};
  for (const line of yaml.split(/\r?\n/)) {
    const top = /^([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line);
    if (top === null) {
      continue;
    }
    const key = top[1];
    const value = top[2];
    if (key !== undefined && value !== undefined) {
      frontmatter[key] = parseScalar(value);
    }
  }
  return { frontmatter, body };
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
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
