"use client";

import { Component, type ReactNode } from "react";

import { useAskAgain } from "@/lib/app/ask-again";

/**
 * What a person sees when a part of Settings cannot load. It says what to do, never what went wrong
 * inside: the details belong in the logs, not on an owner's screen.
 */
export function Unavailable({ what = "This section" }: { error?: unknown; what?: string }) {
  return (
    <div role="alert" className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center">
      <p className="text-base font-semibold text-strong">{what} couldn&apos;t load right now</p>
      <p className="mx-auto mt-1.5 max-w-lg text-sm text-muted-foreground">Try loading this section again. Refresh the page only after saving any other edits. If this continues, contact support.</p>
    </div>
  );
}

type Props = { children: ReactNode; fallback?: (error: unknown) => ReactNode };

/** A busy moment at the backend is asked again without the person having to, as on a whole page (../recovery.tsx). */
function Failed({ error, fallback, retry }: { error: unknown; fallback?: Props["fallback"]; retry: () => void }) {
  if (useAskAgain(error, retry))
    return (
      <p role="status" className="grid min-h-24 place-items-center p-5 text-center text-sm text-muted-foreground">
        This is taking longer than usual. Trying again…
      </p>
    );
  return (
    <>
      {fallback ? fallback(error) : <Unavailable />}
      <button type="button" className="mx-auto block min-h-11 px-3 text-sm font-medium text-brand-300 underline" onClick={retry}>
        Retry this section
      </button>
    </>
  );
}

/**
 * Keeps one failing query from taking the whole page down. A Convex query that cannot run throws while
 * rendering, and without a boundary that reaches the app's "This page couldn't load" screen.
 */
export class Guard extends Component<Props, { error: unknown; failed: boolean }> {
  state = { error: null as unknown, failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }
  retry = () => this.setState({ failed: false, error: null });
  render() {
    return this.state.failed ? <Failed error={this.state.error} fallback={this.props.fallback} retry={this.retry} /> : this.props.children;
  }
}
