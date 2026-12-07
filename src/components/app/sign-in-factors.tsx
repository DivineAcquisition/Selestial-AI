"use client";

import { useSession } from "@clerk/nextjs";
import { useAction, useConvexAuth } from "convex/react";
import { useEffect, useRef } from "react";

import { api } from "../../../convex/_generated/api";

type Ages = [number, number];

/**
 * Whether these factor ages show something new since the last confirmation: another session, a factor
 * used for the first time, or a factor used again (its age went back instead of growing with the clock).
 */
export function factorsChanged(last: { sessionId: string; at: number; ages: Ages } | null, sessionId: string, ages: Ages, now: number): boolean {
  if (!last || last.sessionId !== sessionId) return true;
  const elapsed = Math.floor((now - last.at) / 60_000);
  return ages.some((age, i) => {
    const before = last.ages[i];
    if ((age < 0) !== (before < 0)) return true;
    return age >= 0 && age < before + elapsed - 1;
  });
}

const KEPT = "selestial.signInFactors";

/** The last confirmation, kept for the browser tab so a reload does not confirm again (the record limits how often). */
export function readLast(raw: string | null): { sessionId: string; at: number; ages: Ages } | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { sessionId?: unknown; at?: unknown; ages?: unknown };
    if (typeof value.sessionId !== "string" || typeof value.at !== "number" || !Array.isArray(value.ages) || value.ages.length !== 2 || !value.ages.every((age) => typeof age === "number")) return null;
    return { sessionId: value.sessionId, at: value.at, ages: [value.ages[0], value.ages[1]] };
  } catch {
    return null;
  }
}

function kept(): { sessionId: string; at: number; ages: Ages } | null {
  try {
    return readLast(window.sessionStorage.getItem(KEPT));
  } catch {
    return null;
  }
}

function keep(value: { sessionId: string; at: number; ages: Ages } | null) {
  try {
    if (value) window.sessionStorage.setItem(KEPT, JSON.stringify(value));
    else window.sessionStorage.removeItem(KEPT);
  } catch {
    // Private browsing: confirming again on a reload is harmless.
  }
}

/**
 * Tells the record when this session last used each factor (convex/signInFactors.ts), because the record's
 * runtime does not pass that claim on by itself. Runs when someone signs in and after they confirm a factor
 * again; the record verifies the token, so this decides nothing about access.
 */
export function ConfirmSignInFactors() {
  const { session } = useSession();
  const { isAuthenticated } = useConvexAuth();
  const confirm = useAction(api.signInFactors.confirm);
  const last = useRef<{ sessionId: string; at: number; ages: Ages } | null>(null);
  const ages = session?.factorVerificationAge ?? null;
  const key = ages ? `${ages[0]}:${ages[1]}` : "";

  useEffect(() => {
    if (!isAuthenticated || !session || !ages) return;
    const now = Date.now();
    last.current ??= kept();
    if (!factorsChanged(last.current, session.id, ages, now)) return;
    last.current = { sessionId: session.id, at: now, ages };
    let cancelled = false;
    void (async () => {
      try {
        const token = await session.getToken({ skipCache: true });
        if (!cancelled && token) {
          await confirm({ token });
          keep(last.current);
        }
      } catch {
        // Try again the next time the factors change; until then two-step checks refuse, as before.
        last.current = null;
        keep(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `key` stands for `ages`, which is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, session?.id, key, confirm]);

  return null;
}
