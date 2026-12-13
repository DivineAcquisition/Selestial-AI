"use client";

import { useTransition } from "react";

import { failureReference } from "@/lib/app/failure-reference";

type Props = { error?: unknown; retry: () => void; workspace?: boolean };

const GONE = new Set(["not_found", "not_allowed", "gone"]);

/**
 * A record that was removed, a link for another workspace, or an address with a malformed id: loading again won't
 * help, and "check your connection" would send the person the wrong way. Read from the error's shape only (no
 * Convex import), and nothing from it is shown.
 */
export function isUnavailable(error: unknown): boolean {
  try {
    if (typeof error !== "object" || error === null) return false;
    const data = Object.getOwnPropertyDescriptor(error, "data")?.value as { code?: unknown } | undefined;
    if (data && typeof data === "object" && typeof data.code === "string" && GONE.has(data.code)) return true;
    const message = error instanceof Error ? error.message : "";
    return /ArgumentValidationError|does not match validator/.test(message);
  } catch {
    return false;
  }
}

/** Does not depend on Clerk, Convex, or a working application shell. No exception or current URL is rendered. */
export function Recovery({ error, retry, workspace = false }: Props) {
  const reference = failureReference(error);
  const [pending, start] = useTransition();
  if (isUnavailable(error)) {
    return (
      <section aria-label="Page recovery" className="mx-auto my-12 max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
        <div role="alert">
          <h1 className="font-heading text-xl font-semibold text-strong">This isn’t available</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">It may have been removed, or the link is out of date or belongs to another workspace.</p>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-sm font-medium">
          <a href={workspace ? "/app" : "/"} className="inline-flex min-h-11 items-center rounded-xl bg-brand-500 px-4 text-white">
            {workspace ? "Back to Home" : "Go to the home page"}
          </a>
          {workspace ? <a href="/app/help" className="text-brand-300 underline">Help &amp; Support</a> : <a href="mailto:support@selestial.io" className="text-brand-300 underline">Email support</a>}
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Page recovery" className="mx-auto my-12 max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
      <div role="alert">
        <h1 className="font-heading text-xl font-semibold text-strong">This page couldn’t load</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Check your connection and try loading the page again. If you just submitted something, check its status before submitting again.
        </p>
        {reference ? <p className="mt-2 text-xs text-muted-foreground">Support reference {reference}</p> : null}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-sm font-medium">
        <button type="button" disabled={pending} onClick={() => start(() => retry())} className="min-h-11 rounded-xl bg-brand-500 px-4 text-white disabled:opacity-60">
          {pending ? "Loading…" : "Try loading again"}
        </button>
        {workspace ? <a href="/app/help" className="text-brand-300 underline">Help &amp; Support</a> : <a href="mailto:support@selestial.io" className="text-brand-300 underline">Email support</a>}
      </div>
    </section>
  );
}
