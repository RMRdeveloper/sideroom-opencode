export interface OpenRuleNotes {
  readonly target: string;
  readonly rules: readonly string[];
}

export interface RulesStatus {
  readonly degradedRules: readonly string[];
  readonly openNotes: readonly OpenRuleNotes[];
}

export interface JevNotesPullResult {
  readonly text: string;
  readonly confirmDelivered: () => void;
}

export interface JevReviewChannel {
  readonly hasPendingNotes: (sessionID: string) => boolean;
  readonly pullNotes: (sessionID: string) => JevNotesPullResult | undefined;
  readonly hasReviewedFiles: (
    sessionID: string,
    files: readonly string[],
    cwd: string,
  ) => boolean;
}

export interface SideroomBus {
  readonly emitReviewNote: (sessionID: string, text: string) => void;
  readonly hasPendingReviewNotes: (sessionID: string) => boolean;
  readonly pullReviewNotes: (sessionID: string) => readonly string[];
  readonly registerSettleWaiter: (
    waiter: (sessionID: string) => Promise<void>,
  ) => void;
  readonly waitForSettle: (sessionID: string) => Promise<void>;
  readonly registerRulesStatusProvider: (
    provider: (sessionID: string) => RulesStatus,
  ) => void;
  readonly readRulesStatus: (sessionID: string) => RulesStatus | undefined;
  readonly registerJevChannel: (channel: JevReviewChannel) => void;
  readonly hasPendingJevNotes: (sessionID: string) => boolean;
  readonly pullJevNotes: (sessionID: string) => JevNotesPullResult | undefined;
  readonly hasJevReviewedFiles: (
    sessionID: string,
    files: readonly string[],
    cwd: string,
  ) => boolean;
}

export function createSideroomBus(): SideroomBus {
  const reviewNotes = new Map<string, string[]>();
  const settleWaiters: Array<(sessionID: string) => Promise<void>> = [];
  let rulesStatusProvider: ((sessionID: string) => RulesStatus) | undefined;
  let jevChannel: JevReviewChannel | undefined;

  return {
    emitReviewNote(sessionID, text) {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return;
      }
      const existing = reviewNotes.get(sessionID);
      if (existing === undefined) {
        reviewNotes.set(sessionID, [trimmed]);
      } else {
        existing.push(trimmed);
      }
    },

    hasPendingReviewNotes(sessionID) {
      const notes = reviewNotes.get(sessionID);
      return notes !== undefined && notes.length > 0;
    },

    pullReviewNotes(sessionID) {
      const notes = reviewNotes.get(sessionID);
      if (notes === undefined || notes.length === 0) {
        return [];
      }
      reviewNotes.delete(sessionID);
      return notes;
    },

    registerSettleWaiter(waiter) {
      settleWaiters.push(waiter);
    },

    async waitForSettle(sessionID) {
      await Promise.all(settleWaiters.map((waiter) => waiter(sessionID)));
    },

    registerRulesStatusProvider(provider) {
      rulesStatusProvider = provider;
    },

    readRulesStatus(sessionID) {
      return rulesStatusProvider?.(sessionID);
    },

    registerJevChannel(channel) {
      jevChannel = channel;
    },

    hasPendingJevNotes(sessionID) {
      return jevChannel?.hasPendingNotes(sessionID) ?? false;
    },

    pullJevNotes(sessionID) {
      return jevChannel?.pullNotes(sessionID);
    },

    hasJevReviewedFiles(sessionID, files, cwd) {
      return jevChannel?.hasReviewedFiles(sessionID, files, cwd) ?? false;
    },
  };
}
