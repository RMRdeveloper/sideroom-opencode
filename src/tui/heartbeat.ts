export interface HeartbeatOptions {
  readonly attempt: () => Promise<boolean>;
  readonly onAvailable: () => void | Promise<void>;
  readonly onError: (error: unknown) => void;
  readonly intervalMs: number;
  readonly schedule?: (callback: () => void, intervalMs: number) => () => void;
}

function defaultSchedule(
  callback: () => void,
  intervalMs: number,
): () => void {
  const handle = setInterval(callback, intervalMs);
  return () => {
    clearInterval(handle);
  };
}

export function startHeartbeat({
  attempt,
  onAvailable,
  onError,
  intervalMs,
  schedule = defaultSchedule,
}: HeartbeatOptions): () => void {
  let stopped = false;
  let inFlight = false;

  const run = async (): Promise<void> => {
    if (stopped || inFlight) {
      return;
    }
    inFlight = true;
    try {
      const available = await attempt();
      if (stopped || !available) {
        return;
      }
      await onAvailable();
    } catch (error) {
      if (!stopped) {
        onError(error);
      }
    } finally {
      inFlight = false;
    }
  };

  void run();
  const cancel = schedule(() => {
    void run();
  }, intervalMs);

  return () => {
    stopped = true;
    cancel();
  };
}
