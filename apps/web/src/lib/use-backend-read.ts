import { useCallback, useEffect, useRef, useState } from "react";

import { asBackendUnavailable, isBackendUnavailable, type BackendFailure } from "./backend-availability";

export type BackendReadStatus = "loading" | "ready" | "unavailable" | "error";

export type BackendReadState<T> = {
  status: BackendReadStatus;
  data: T | null;
  failure: BackendFailure | null;
  error: Error | null;
  reload: () => void;
};

/**
 * One read, three honest outcomes: loading (bounded by a timeout so it cannot spin forever),
 * ready, or unavailable/error. Never resolves to "empty" because the backend refused to answer.
 */
export function useBackendRead<T>(
  load: () => Promise<T>,
  options: { timeoutMs?: number } = {},
): BackendReadState<T> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const [status, setStatus] = useState<BackendReadStatus>("loading");
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<BackendFailure | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setFailure(null);
    setError(null);

    const timeout = new Promise<never>((_, reject) => {
      const id = setTimeout(() => {
        reject(new TypeError("Failed to fetch (timed out)"));
      }, timeoutMs);
      (id as unknown as { unref?: () => void }).unref?.();
    });

    Promise.race([loadRef.current(), timeout])
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        const typed = asBackendUnavailable(cause);
        if (isBackendUnavailable(typed)) {
          setFailure(typed.failure);
          setStatus("unavailable");
          return;
        }
        setError(typed instanceof Error ? typed : new Error(String(typed)));
        setStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, timeoutMs]);

  return { status, data, failure, error, reload };
}
