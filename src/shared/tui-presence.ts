export interface TuiPresenceOptions {
  readonly now?: () => number;
  readonly ttlMs?: number;
}

export interface TuiPresence {
  readonly attach: (clientId: string) => void;
  readonly detach: (clientId: string) => void;
  readonly isAttached: () => boolean;
  readonly clear: () => void;
}

const DEFAULT_TTL_MS = 15_000;

export function createTuiPresence({
  now = Date.now,
  ttlMs = DEFAULT_TTL_MS,
}: TuiPresenceOptions = {}): TuiPresence {
  const clients = new Map<string, number>();

  const prune = (): void => {
    const cutoff = now() - ttlMs;
    for (const [clientId, lastSeen] of clients) {
      if (lastSeen < cutoff) {
        clients.delete(clientId);
      }
    }
  };

  return {
    attach(clientId) {
      if (clientId.length === 0) {
        return;
      }
      prune();
      clients.set(clientId, now());
    },
    detach(clientId) {
      clients.delete(clientId);
    },
    isAttached() {
      prune();
      return clients.size > 0;
    },
    clear() {
      clients.clear();
    },
  };
}
