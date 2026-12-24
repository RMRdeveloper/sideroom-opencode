export interface CompletedToolCall {
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly metadata: Record<string, unknown> | undefined;
}

export interface HistoryMessage {
  readonly type?: unknown;
  readonly content?: unknown;
  readonly state?: unknown;
}

export function completedToolCalls(
  messages: readonly unknown[],
): readonly CompletedToolCall[] {
  const calls: CompletedToolCall[] = [];
  for (const message of messages) {
    const record = asRecord(message);
    if (
      record === undefined
      || record.type !== 'assistant'
      || !Array.isArray(record.content)
    ) {
      continue;
    }
    for (const rawPart of record.content) {
      const part = asRecord(rawPart);
      if (
        part === undefined
        || part.type !== 'tool'
        || typeof part.name !== 'string'
      ) {
        continue;
      }
      const state = asRecord(part.state);
      if (
        state === undefined
        || state.status !== 'completed'
        || asRecord(state.input) === undefined
      ) {
        continue;
      }
      calls.push({
        name: part.name,
        input: asRecord(state.input) ?? {},
        metadata: asRecord(state.metadata),
      });
    }
  }
  return calls;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}
