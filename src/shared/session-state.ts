export interface SessionRegistry<T> {
  readonly get: (sessionID: string) => T;
  readonly has: (sessionID: string) => boolean;
  readonly set: (sessionID: string, value: T) => void;
  readonly delete: (sessionID: string) => void;
  readonly fork: (sourceSessionID: string, targetSessionID: string) => void;
  readonly entries: () => IterableIterator<[string, T]>;
}

export function createSessionRegistry<T>(
  createInitial: () => T,
  clone?: (source: T) => T,
): SessionRegistry<T> {
  const states = new Map<string, T>();

  return {
    get(sessionID) {
      const existing = states.get(sessionID);
      if (existing !== undefined) {
        return existing;
      }
      const created = createInitial();
      states.set(sessionID, created);
      return created;
    },

    has(sessionID) {
      return states.has(sessionID);
    },

    set(sessionID, value) {
      states.set(sessionID, value);
    },

    delete(sessionID) {
      states.delete(sessionID);
    },

    fork(sourceSessionID, targetSessionID) {
      const source = states.get(sourceSessionID);
      if (source === undefined) {
        return;
      }
      states.set(
        targetSessionID,
        clone === undefined ? createInitial() : clone(source),
      );
    },

    entries() {
      return states.entries();
    },
  };
}
