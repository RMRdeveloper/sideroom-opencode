export interface TuiPresenceOptions {
  readonly now?: () => number;
  readonly ttlMs?: number;
}

export interface TuiPresence {
  readonly attach: (clientId: string, activeSessionID?: string) => void;
  readonly detach: (clientId: string) => void;
  readonly isAttached: () => boolean;
  readonly canShow: (sessionID: string) => boolean;
  readonly clear: () => void;
}

interface TuiClient {
  readonly lastSeen: number;
  readonly activeSessionID: string | undefined;
}

const DEFAULT_TTL_MS = 15_000;

export function createTuiPresence({
  now = Date.now,
  ttlMs = DEFAULT_TTL_MS,
}: TuiPresenceOptions = {}): TuiPresence {
  const clients = new Map<string, TuiClient>();

  const prune = (): void => {
    const cutoff = now() - ttlMs;
    for (const [clientId, client] of clients) {
      if (client.lastSeen < cutoff) {
        clients.delete(clientId);
      }
    }
  };

  return {
    attach(clientId, activeSessionID) {
      if (clientId.length === 0) {
        return;
      }
      prune();
      clients.set(clientId, {
        lastSeen: now(),
        activeSessionID:
          activeSessionID !== undefined && activeSessionID.length > 0
            ? activeSessionID
            : undefined,
      });
    },
    detach(clientId) {
      clients.delete(clientId);
    },
    isAttached() {
      prune();
      return clients.size > 0;
    },
    canShow(sessionID) {
      prune();
      for (const client of clients.values()) {
        if (
          client.activeSessionID === undefined
          || client.activeSessionID === sessionID
        ) {
          return true;
        }
      }
      return false;
    },
    clear() {
      clients.clear();
    },
  };
}
