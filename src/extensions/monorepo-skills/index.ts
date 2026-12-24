import type { Plugin } from '@opencode/plugin';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { parseSkillFile } from '../skills-pack/loader.ts';
import {
  MONOREPO_SKILLS_NOTE,
  MONOREPO_SKILLS_NOTE_HEADING,
} from './prompt.ts';
import { findMonorepoSkillFiles } from './scan.ts';

export async function registerMonorepoSkills(ctx: Plugin.Context): Promise<void> {
  let hasMonorepoSkills = false;

  await ctx.skill.transform((editor) => {
    hasMonorepoSkills = false;
    const files = findMonorepoSkillFiles(ctx.location.directory);
    for (const filePath of files) {
      const skill = parseSkillFile(filePath);
      if (skill === undefined) {
        continue;
      }
      if (editor.get(skill.id) !== undefined) {
        continue;
      }
      editor.add(skill);
      hasMonorepoSkills = true;
    }
  });

  await ctx.session.hook('context', (event) => {
    if (!hasMonorepoSkills) {
      return;
    }
    appendSystemPartIfMissing(
      event.system,
      MONOREPO_SKILLS_NOTE_HEADING,
      MONOREPO_SKILLS_NOTE,
    );
  });
}
