"use client";

import { createContext, useCallback, useContext } from "react";

import { codeOf, messageOf } from "./request-error";

/**
 * Some Owner changes need a sign-in from the last ten minutes (convex/lib/recentSignIn.ts). When the server refuses
 * one with the code `recent_sign_in`, the request's runner asks the person to confirm it's them
 * (src/components/app/confirm-sign-in.tsx) and sends the same request once more. Backing out leaves nothing changed.
 * The browser decides nothing: the server checks the verified factor ages again on the retry.
 */
export type AskToConfirm = (reason: string) => Promise<boolean>;

export const RecentSignInContext = createContext<AskToConfirm | null>(null);

/** Runs `work`; when it is refused for want of a recent sign-in, asks the person to confirm it's them and runs it once more. */
export function useRecentSignIn() {
  const ask = useContext(RecentSignInContext);
  return useCallback(
    async <T>(work: () => Promise<T>): Promise<T> => {
      try {
        return await work();
      } catch (caught) {
        if (!ask || codeOf(caught) !== "recent_sign_in") throw caught;
        if (!(await ask(messageOf(caught)))) throw caught;
        return await work();
      }
    },
    [ask],
  );
}
