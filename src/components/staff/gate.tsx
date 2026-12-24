"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { missingSetup } from "@/components/app/not-set-up";
import { Panel } from "@/components/app/shell";
import { SecondFactor } from "@/components/app/support/verify";
import type { StaffMe } from "@/components/staff/shell";
import { Skeleton } from "@/components/ui/skeleton";
import { AUTH, withNext } from "@/lib/auth/routes";

import { api } from "../../../convex/_generated/api";

/** The frame a staff page sits in once the person is confirmed, and what the gate calls the place it opens. */
type Frame = { shell: React.ComponentType<{ me: StaffMe; children: React.ReactNode }>; place: string };

/**
 * The one door for Selestial's own people: the staff console (/staff, StaffShell) and HQ (/sales, HqShell) open
 * through it, so both ask for the same sign-in and the same second factor. Separate from any company workspace.
 * Every read and write is checked again on the server (staffQuery, staffMutation); this gate only decides what to
 * draw, and to anyone who is not staff it looks like a page that does not exist.
 */
export function StaffGate({ shell, place, children }: Frame & { children: React.ReactNode }) {
  // A deployment with no sign-in or record (a preview without settings) has no providers to ask.
  if (missingSetup().length > 0) return <NotFound />;
  return (
    <StaffCheck shell={shell} place={place}>
      {children}
    </StaffCheck>
  );
}

function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/50 p-6">
      <p className="text-base font-semibold text-strong">Not found.</p>
    </main>
  );
}

/**
 * Signed out: off to sign-in, which remembers the page. On the staff host the sign-in page lives on the
 * workspace host, and the person comes back here afterwards (src/lib/hosts.ts).
 */
function ToSignIn() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    router.replace(withNext(AUTH.login, pathname));
  }, [pathname, router]);
  return null;
}

function StaffCheck({ shell: Shell, place, children }: Frame & { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isLoaded, isSignedIn } = useAuth();
  const me = useQuery(api.staff.me, isAuthenticated ? {} : "skip");
  if (isLoaded && !isSignedIn) return <ToSignIn />;
  if (isLoading || !isLoaded || (isAuthenticated && me === undefined)) {
    return (
      <div className="flex min-h-dvh bg-muted/50" aria-busy="true" aria-label="Loading">
        <div className="hidden w-64 shrink-0 border-r border-border bg-card p-4 lg:grid lg:content-start lg:gap-3">
          <Skeleton className="h-8 w-36" />
          {Array.from({ length: 9 }, (_, index) => (
            <Skeleton key={index} className="h-7 w-full" />
          ))}
        </div>
        <div className="flex-1 p-6">
          <Skeleton className="h-9 w-64" />
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
          <Skeleton className="mt-5 h-72 w-full rounded-2xl" />
        </div>
      </div>
    );
  }
  if (!me) return <NotFound />;
  const { twoStep } = me;
  // Interim mode (no second factor on the sign-in plan): the first factor, re-confirmed by email, on the same clocks.
  const interim = twoStep.mode === "interim_reverify" && twoStep.age !== null && twoStep.age < 0;
  const age = interim ? twoStep.firstFactorAge : twoStep.age;
  if (age === null || age < 0 || age > twoStep.sessionMinutes) return <StaffTwoStep age={age} interim={interim} place={place} />;
  return (
    <Shell me={me}>
      {interim ? <p className="border-b border-border bg-card px-4 py-2 text-xs text-muted-foreground">Two-step isn&apos;t available on the sign-in plan yet, so you are asked to confirm by emailed code instead. Support sessions still need two-step.</p> : null}
      {age > twoStep.recentMinutes - 1 ? <RecentTwoStepBar interim={interim} /> : null}
      {children}
    </Shell>
  );
}

/**
 * The staff console and HQ open only for a sign-in confirmed with a second factor (convex/lib/support/access.ts,
 * requireStaffSecondFactor). The server refuses every staff call otherwise; this says what to do about it.
 */
function StaffTwoStep({ age, interim, place }: { age: number | null; interim: boolean; place: string }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/50 p-6">
      <Panel flush className="w-full max-w-md">
        <div className="grid gap-3 p-6">
          <h1 className="text-lg font-semibold text-strong">Confirm it&apos;s you</h1>
          {age === null ? (
            <p className="text-sm text-muted-foreground">Your sign-in doesn&apos;t say when you last used your second factor. Sign out and sign in again; if this stays, the sign-in service&apos;s session claims need setting up (docs/foundation/03-authentication.md).</p>
          ) : interim ? (
            <p className="text-sm text-muted-foreground">Confirm it&apos;s you with a code we email you to open {place}.</p>
          ) : age < 0 ? (
            <p className="text-sm text-muted-foreground">
              Two-step verification is needed to open {place}. Turn it on in <Link className="font-medium text-foreground underline underline-offset-2" href="/app/settings/security">your account security settings</Link>, then come back.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">It&apos;s been a while since you confirmed your second factor. Confirm it to keep using {place}.</p>
          )}
          {interim ? <SecondFactor level="first_factor" onVerified={() => undefined} label="Confirm and open" /> : age !== null && age >= 0 ? <SecondFactor onVerified={() => undefined} label="Confirm and open" /> : null}
        </div>
      </Panel>
    </main>
  );
}

/** Admin-only and sensitive staff actions need a second factor from the last ten minutes. */
function RecentTwoStepBar({ interim }: { interim: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-border bg-card px-4 py-2 text-xs text-muted-foreground">
      {open ? (
        <div className="max-w-sm">
          <SecondFactor level={interim ? "first_factor" : "second_factor"} onVerified={() => setOpen(false)} label="Confirm" />
        </div>
      ) : (
        <span>
          Sensitive actions (admin changes, money, deletion, suspension) need your second factor confirmed in the last ten minutes.{" "}
          <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => setOpen(true)}>
            Confirm now
          </button>
        </span>
      )}
    </div>
  );
}
