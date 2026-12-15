"use client";

import { useRef } from "react";

/**
 * A key for a request the server deduplicates (chat.send's clientKey). Trying the same request again
 * after an error reuses the key, so a send that reached the server before the connection dropped is
 * found, not repeated. A different request (another seed) or a finished one (`done`) gets a new key.
 */
export function useRetryKey(prefix: string, workspace?: { drafts: Map<string, string>; draftKey: string }) {
  // The signed-in provider owns these in-memory keys for exactly as long as its drafts.
  const slot = "retry:" + workspace?.draftKey;
  const current = useRef<{ seed: string; key: string } | null>(null);
  return {
    key(seed: string): string {
      if (workspace) {
        const saved = workspace.drafts.get(slot);
        if (saved && workspace.drafts.get(slot + ":seed") === seed) return saved;
      }
      if (!current.current || current.current.seed !== seed) current.current = { seed, key: `${prefix}-${newId()}` };
      workspace?.drafts.set(slot, current.current.key);
      workspace?.drafts.set(slot + ":seed", seed);
      return current.current.key;
    },
    done() {
      workspace?.drafts.delete(slot);
      workspace?.drafts.delete(slot + ":seed");
      current.current = null;
    },
  };
}

function newId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
