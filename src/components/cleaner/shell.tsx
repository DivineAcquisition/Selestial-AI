"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { reportLinkFailure } from "@/lib/app/report-failure";
import { failureKind, messageOf } from "@/lib/app/request-error";
import { useEffect, useState, type ReactNode } from "react";

import { convexUrl } from "@/lib/app/config";
import { cn } from "@/lib/utils";
import { LinkPageDemoStrip } from "@/components/cleaner/demo-strip";
import { Loading as Waiting } from "@/components/app/load-problem";
import { useStill } from "@/components/still";

let client: ConvexReactClient | null = null;

/** Every press on these pages goes through here, so one that fails is reported once, whichever page it was on. The page itself tells the person. */
function linkClient(url: string): ConvexReactClient {
  const made = new ConvexReactClient(url);
  const heard = <Call extends (ref: never, ...rest: never[]) => Promise<unknown>>(call: Call) =>
    ((ref: never, ...rest: never[]) => {
      const answer = call.call(made, ref, ...rest);
      answer.catch((error: unknown) => reportLinkFailure(error, getFunctionName(ref as FunctionReference<"mutation">).split(":").pop()!));
      return answer;
    }) as Call;
  made.mutation = heard(made.mutation);
  made.action = heard(made.action);
  return made;
}

/** The live record for the cleaner pages. No sign-in: the link in the address is the only authorization. */
export function CleanerProviders({ children }: { children: ReactNode }) {
  const url = convexUrl();
  if (!url) {
    return (
      <Page company={null} title="Not available yet">
        <Notice tone="neutral" title="This page is not set up yet">
          Please contact the office that sent you this link.
        </Notice>
      </Page>
    );
  }
  client ??= linkClient(url);
  return (
    <ConvexProvider client={client}>
      <LinkPageDemoStrip />
      {children}
    </ConvexProvider>
  );
}

/** The words meant for a person from a refused action, or a plain fallback. Never a stack or a raw response. */
export function problemWords(error: unknown): string {
  const kind = failureKind(error);
  if (kind === "server" || kind === "unknown") return "Something went wrong on our side, so this may not have gone through. Check what this page says now, then try again.";
  return messageOf(error, "This link or item is unavailable. Ask the office for a new link.");
}

/** `header` stands in for the plain company and title when a page has its own; `strip` sits under it and stays in view. */
export function Page({ company, title, header, strip, wide, children }: { company: string | null; title: string; header?: ReactNode; strip?: ReactNode; /** Uses a large screen's width, for a page with a list beside its actions. */ wide?: boolean; children: ReactNode }) {
  // Inside a still (src/components/still.tsx) the same look is drawn without a landmark or a heading.
  const still = useStill();
  const Main = still ? "div" : "main";
  const Header = still ? "div" : "header";
  const Title = still ? "p" : "h1";
  return (
    <Main className={cn("mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-4 pt-5 pb-28", wide && "lg:max-w-5xl lg:pt-10")}>
      {header ? (
        <>
          <div className={cn("overflow-hidden shadow-(--elevation-xs)", strip ? "-mb-4 rounded-t-2xl" : "rounded-2xl")}>{header}</div>
          {strip}
        </>
      ) : (
        <Header className="flex flex-col gap-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase" data-testid="company">
            {company ?? "Selestial"}
          </p>
          <Title className="text-xl font-semibold tracking-tight">{title}</Title>
        </Header>
      )}
      {children}
    </Main>
  );
}

export function Card({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  const still = useStill();
  const Section = still ? "div" : "section";
  const Title = still ? "p" : "h2";
  return (
    <Section className={cn("flex flex-col gap-2 rounded-2xl border border-border bg-card p-4", className)}>
      {title ? <Title className="text-sm font-semibold">{title}</Title> : null}
      {children}
    </Section>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

const TONES = {
  neutral: "border-border bg-muted/40",
  good: "border-emerald-500/40 bg-emerald-500/10",
  warn: "border-amber-500/40 bg-amber-500/10",
  bad: "border-red-500/40 bg-red-500/10",
} as const;

export function Notice({ tone, title, children, testId }: { tone: keyof typeof TONES; title: string; children?: ReactNode; testId?: string }) {
  return (
    <div role="status" data-testid={testId} className={cn("flex flex-col gap-1 rounded-2xl border p-4 text-sm", TONES[tone])}>
      <p className="font-semibold">{title}</p>
      {children ? <div className="text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function Problem({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm">
      {message}
    </p>
  );
}

const BUTTONS = {
  primary: "bg-brand-500 text-white active:bg-brand-700",
  secondary: "border border-border bg-background text-foreground active:bg-muted",
  danger: "border border-red-500/50 bg-background text-red-600 active:bg-red-500/10",
} as const;

/** A full-width button sized for a thumb. While its action runs it is disabled, so a double tap is one request. */
export function Action({ kind = "primary", busy = false, disabled = false, onPress, children, testId }: { kind?: keyof typeof BUTTONS; busy?: boolean; disabled?: boolean; onPress: () => void; children: ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={busy || disabled}
      aria-busy={busy}
      onClick={onPress}
      className={cn("min-h-12 w-full rounded-xl px-4 text-base font-semibold transition-opacity disabled:opacity-50", BUTTONS[kind])}
    >
      {busy ? "Working…" : children}
    </button>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <Page company={null} title="Loading…">
      <Waiting title={`We couldn’t load ${what}`}>
        <div aria-busy="true" className="flex flex-col gap-3">
          <div className="h-24 animate-pulse rounded-2xl bg-muted" />
          <div className="h-40 animate-pulse rounded-2xl bg-muted" />
          <p className="sr-only">Loading {what}</p>
        </div>
      </Waiting>
    </Page>
  );
}

/** Sends one file to the address the server gave for it. */
export async function sendFile<Id extends string>(url: string, file: File): Promise<Id> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file });
    if (!response.ok) throw new Error(`upload_${response.status}`);
    return ((await response.json()) as { storageId: Id }).storageId;
  } catch (error) {
    reportLinkFailure(error, "upload");
    throw error;
  }
}

/** Text a cleaner has typed, kept on this phone until it is sent, so a dropped connection or a closed tab loses nothing. */
export function useDraft(key: string): [string, (value: string) => void, () => void] {
  const storageKey = `selestial.draft.${key}`;
  const [value, setValue] = useState("");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      // Restoring a saved draft once, after the page is on the phone.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setValue(saved);
    } catch {
      // Private mode or no storage: the draft just is not kept.
    }
  }, [storageKey]);
  const set = (next: string) => {
    setValue(next);
    try {
      if (next) window.localStorage.setItem(storageKey, next);
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Ignored for the same reason.
    }
  };
  return [value, set, () => set("")];
}

/** The part of a link that names it, without the signature: safe to use as a key on the phone. */
export function linkKey(token: string): string {
  return token.split(".")[0] ?? "link";
}

export function TextBox({ value, onChange, placeholder, label, testId, maxLength = 1000, rows = 3, hideLabel, autoFocus }: { value: string; onChange: (value: string) => void; placeholder?: string; label: string; testId?: string; maxLength?: number; rows?: number; /** Keeps the label for a screen reader only, where the box says it itself. */ hideLabel?: boolean; autoFocus?: boolean }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className={hideLabel ? "sr-only" : "font-medium"}>{label}</span>
      <textarea
        data-testid={testId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={rows}
        maxLength={maxLength}
        // Only where pressing a button opened this box to be typed in.
        autoFocus={autoFocus}
        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base outline-none focus:border-brand-500"
      />
    </label>
  );
}
