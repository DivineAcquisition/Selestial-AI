"use client";

import { useRef } from "react";

/**
 * A key for a request the server deduplicates (chat.send's clientKey). Trying the same request again
 * after an error reuses the key, so a send that reached the server before the connection dropped is
 * found, not repeated. A different request (another seed) or a finished one (`done`) gets a new key.
 */
export function useRetryKey(prefix: string) {
  const current = useRef<{ seed: string; key: string } | null>(null);
  return {
    key(seed: string): string {
      if (!current.current || current.current.seed !== seed) current.current = { seed, key: `${prefix}-${newId()}` };
      return current.current.key;
    },
    done() {
      current.current = null;
    },
  };
}

function newId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
