"use client";

import { Aura } from "@/components/app/billing/paywall-art";
import { MissingArt, OfflineArt } from "@/components/brand/illustrations";
import { useTransition } from "react";

import { useAskAgain } from "@/lib/app/ask-again";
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

const primary =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-[#6838ef] px-5 text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgba(104,56,239,0.8)] hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:opacity-60";
const secondary =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7B57FA]/25 bg-card px-5 text-sm font-semibold text-strong hover:bg-[#F3EFFF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] dark:hover:bg-white/10";
const quiet = "text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline dark:text-[#C3B6FE]";

/**
 * The frame both answers share: Selestial's illustration on the lavender aura beside the words, the ads' small eyebrow
 * with its violet square, the heading, and what to do next.
 */
function Frame({ art, eyebrow, children }: { art: React.ReactNode; eyebrow: string; children: React.ReactNode }) {
  return (
    <section aria-label="Page recovery" className="mx-auto my-10 grid w-full max-w-3xl isolate overflow-hidden rounded-3xl bg-card [clip-path:inset(0_round_1.5rem)] shadow-[0_40px_90px_-50px_rgba(91,47,224,0.55)] ring-1 ring-[#7B57FA]/15 md:grid-cols-[0.9fr_1.1fr] dark:ring-white/10">
      <Aura className="grid min-h-52 place-items-center p-8">{art}</Aura>
      <div className="grid content-center gap-4 p-7 sm:p-9">
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.14em] text-[#5E5872] uppercase dark:text-white/65">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E]" />
          {eyebrow}
        </p>
        {children}
      </div>
    </section>
  );
}

/** Does not depend on Clerk, Convex, or a working application shell. No exception or current URL is rendered. */
export function Recovery({ error, retry, workspace = false }: Props) {
  const reference = failureReference(error);
  const [pending, start] = useTransition();
  const again = useAskAgain(error, retry);
  const help = workspace ? (
    <a href="/app/help" className={quiet}>
      Help &amp; Support
    </a>
  ) : (
    <a href="mailto:support@selestial.io" className={quiet}>
      Email support
    </a>
  );
  if (again) {
    return (
      <p role="status" className="grid min-h-60 place-items-center p-10 text-sm text-muted-foreground">
        This is taking longer than usual. Trying again…
      </p>
    );
  }
  if (isUnavailable(error)) {
    return (
      <Frame art={<MissingArt />} eyebrow="Link out of date">
        <div role="alert">
          <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-strong">This isn’t available</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">It may have been removed, or the link is out of date or belongs to another workspace.</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <a href={workspace ? "/app" : "/"} className={primary}>
            {workspace ? "Back to Home" : "Go to the home page"}
          </a>
          {help}
        </div>
      </Frame>
    );
  }
  return (
    <Frame art={<OfflineArt />} eyebrow="Something went wrong">
      <div role="alert">
        <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-strong">This page couldn’t load</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          Check your connection and try loading the page again. If you just submitted something, check its status before submitting again.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={pending} onClick={() => start(() => retry())} className={primary}>
          {pending ? "Loading…" : "Try loading again"}
        </button>
        <a href={workspace ? "/app" : "/"} className={secondary}>
          {workspace ? "Back to Home" : "Go to the home page"}
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {help}
        {reference ? (
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            Support reference <span className="font-mono text-strong">{reference}</span>
          </span>
        ) : null}
      </div>
    </Frame>
  );
}
