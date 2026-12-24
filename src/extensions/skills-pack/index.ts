import type { Plugin } from '@opencode/plugin';
import { PACKAGED_SKILLS_DIR } from '../../shared/paths.ts';
import { loadSkillsFromDirectory } from './loader.ts';

export async function registerPackagedSkills(
  ctx: Plugin.Context,
  skillsDirectory = PACKAGED_SKILLS_DIR,
): Promise<void> {
  const packaged = loadSkillsFromDirectory(skillsDirectory);
  await ctx.skill.transform((editor) => {
    for (const skill of packaged) {
      if (editor.get(skill.id) !== undefined) {
        continue;
      }
      editor.add(skill);
    }
  });
}
