"use client";

import { Component, Fragment } from "react";

import { RotateCcw, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

type Props = { children: React.ReactNode; compact?: boolean; onBack?: () => void; /** For a suggestion on someone's page: a failure shows nothing there, and Help & Support still opens as usual. */ quiet?: boolean };

function words(error: unknown): { title: string; body: string; missing: boolean } {
  const text = error instanceof Error ? error.message : "";
  if (/not found|does not match validator|invalid argument/i.test(text)) return { title: "This request isn't available", body: "It may belong to someone else in your company, or the link is wrong.", missing: true };
  return { title: "Help & Support didn't load", body: "Your requests are safe. Try again in a moment, or write to support@selestial.io.", missing: false };
}

/** Keeps a Help & Support failure inside Help & Support: the page underneath keeps working. */
export class HelpBoundary extends Component<Props, { error: unknown; attempt: number }> {
  state = { error: null as unknown, attempt: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    if (this.state.error === null) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    if (this.props.quiet) return null;
    const said = words(this.state.error);
    return (
      <div role="alert" className={cn("rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 text-sm", this.props.compact ? "m-1 p-3" : "my-4 p-5")}>
        <p className="flex items-center gap-2 font-semibold text-strong">
          <TriangleAlert className="size-4 text-brand-300" aria-hidden /> {said.title}
        </p>
        <p className="mt-1.5 leading-relaxed text-muted-foreground">{said.body}</p>
        <div className="mt-3 flex gap-2">
          {said.missing && this.props.onBack ? (
            <button type="button" onClick={this.props.onBack} className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-xs font-medium text-strong hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
              Back to my requests
            </button>
          ) : (
            <button
              type="button"
              onClick={() => this.setState((before) => ({ error: null, attempt: before.attempt + 1 }))}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-strong hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <RotateCcw className="size-3.5" aria-hidden /> Try again
            </button>
          )}
        </div>
      </div>
    );
  }
}
