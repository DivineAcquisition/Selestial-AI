"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useSession, useUser } from "@clerk/nextjs";
import { useAction } from "convex/react";
import { useCallback, useMemo, useRef, useState } from "react";

import { SecondFactor } from "@/components/app/support/verify";
import { Button } from "@/components/ui/button";
import { RecentSignInContext, type AskToConfirm } from "@/lib/app/recent-sign-in";
import { messageOf } from "@/lib/app/request-error";

import { api } from "../../../convex/_generated/api";

/**
 * Asks the person to confirm it's them when a change needs a sign-in from the last ten minutes
 * (src/lib/app/recent-sign-in.ts, convex/lib/recentSignIn.ts): with their second factor, or with a code emailed to
 * them when they have none. The confirmation is recorded for this session (convex/signInFactors.ts) before the
 * request is sent again, so the retry is checked against it.
 */
export function RecentSignInProvider({ children }: { children: React.ReactNode }) {
  const [reason, setReason] = useState<string | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const finish = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setReason(null);
  }, []);

  const ask = useCallback<AskToConfirm>((next) => {
    resolver.current?.(false);
    setReason(next);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const value = useMemo(() => ask, [ask]);
  return (
    <RecentSignInContext.Provider value={value}>
      {children}
      <ConfirmItsYou reason={reason} onDone={finish} />
    </RecentSignInContext.Provider>
  );
}

function ConfirmItsYou({ reason, onDone }: { reason: string | null; onDone: (confirmed: boolean) => void }) {
  const { user } = useUser();
  const { session } = useSession();
  const record = useAction(api.signInFactors.confirm);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const level = user?.twoFactorEnabled ? "second_factor" : "first_factor";

  async function verified() {
    setBusy(true);
    setError(null);
    try {
      // Record the new confirmation for this session now, so the retry is checked against it.
      const token = await session?.getToken({ skipCache: true });
      if (token) await record({ token });
      onDone(true);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog.Root open={reason !== null} onOpenChange={(next: boolean) => (next || busy ? undefined : onDone(false))}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-alert bg-black/40 transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-alert grid w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0 motion-reduce:transition-none sm:p-6">
          <div className="grid gap-1.5">
            <AlertDialog.Title className="font-heading text-lg leading-snug text-strong">Confirm it&apos;s you</AlertDialog.Title>
            <AlertDialog.Description render={<div />} className="text-sm leading-relaxed text-muted-foreground">
              {reason}
            </AlertDialog.Description>
          </div>
          {reason !== null ? <SecondFactor level={level} label="Confirm and continue" busy={busy} onVerified={verified} /> : null}
          <p className="text-xs text-muted-foreground">Can&apos;t get a code? Signing out and back in counts too. Then try the change again.</p>
          {error ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end">
            <AlertDialog.Close render={<Button variant="ghost" size="sm" disabled={busy} />}>Cancel</AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
