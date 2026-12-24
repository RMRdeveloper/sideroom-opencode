import type { SystemPart } from '@opencode/ai/effect';

export function appendSystemPartIfMissing(
  system: SystemPart[],
  heading: string,
  text: string,
): void {
  const alreadyPresent = system.some(
    (part) => typeof part.text === 'string' && part.text.includes(heading),
  );
  if (alreadyPresent) {
    return;
  }
  system.push({ type: 'text', text } as SystemPart);
}
