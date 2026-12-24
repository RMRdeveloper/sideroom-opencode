import { GUIDELINE_SKILL_PATH, LANGUAGE_GUIDES } from './catalog.ts';

export const GUIDELINES_REMINDER_HEADING =
  'Sideroom coding guidelines (always-on reminder):';

const LANGUAGE_GUIDE_INDEX = LANGUAGE_GUIDES.map(
  ({ extensions, path }) => `${extensions.join('/')} ${path}`,
).join('; ');

export const GUIDELINES_REMINDER = `${GUIDELINES_REMINDER_HEADING}
Before write, edit, or patch of a source file, call sideroom_guidelines with the target path. Reuse loaded guides across the session; reload after compaction or fork. Alternatively, use the read tool without offset or limit to load in full:
- ${GUIDELINE_SKILL_PATH}
- for the target extension, one of: ${LANGUAGE_GUIDE_INDEX}
Only full loads without truncation count. Until loaded, do not call write, edit, or patch and do not mutate files through shell or another tool; the extension blocks those mutations. Other files (Markdown, JSON, YAML, text) need no guide.`;
