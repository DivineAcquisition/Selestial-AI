import { useCallback, useState } from "react";

import { messageOf } from "../lib/errors";

/**
 * Runs one server action at a time for a screen: which one is busy, and the words of the last refusal. A button tap
 * while another action runs does nothing, so a double tap never sends twice.
 */
export function useRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <R,>(key: string, action: () => Promise<R>): Promise<R | undefined> => {
      if (busy) return undefined;
      setBusy(key);
      setError(null);
      try {
        return await action();
      } catch (caught) {
        setError(messageOf(caught));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );
  return { busy, error, setError, run };
}
