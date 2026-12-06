"use client";

/**
 * Small reader actions on a page: "Was this helpful?", "Open in Selestial" and the Markdown copy. Each sends one
 * count (docs-actions.ts): the page's id and nothing else. No free text is collected here; the way to tell us more is
 * Help & Support, inside the workspace, where a report reaches a person.
 */
import { useState } from "react";

import { recordDocSignal } from "@/app/docs-actions";
import { ArrowRight, FileText, LifeBuoy, ThumbsDown, ThumbsUp } from "@/components/icons";
import { cn } from "@/lib/utils";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function OpenInSelestial({ pageId, label, href }: { pageId: string; label: string; href: string }) {
  return (
    <a
      href={href}
      onClick={() => void recordDocSignal("open_in_app", pageId)}
      className={cn("inline-flex h-9 items-center gap-2 rounded-lg bg-brand-500 px-3.5 text-sm font-medium text-white transition-colors hover:bg-brand-300", focusRing)}
    >
      {label}
      <ArrowRight className="size-4" aria-hidden />
    </a>
  );
}

export function Feedback({ pageId, markdownHref }: { pageId: string; markdownHref: string }) {
  const [answer, setAnswer] = useState<"helpful" | "not_helpful" | null>(null);
  const choose = (kind: "helpful" | "not_helpful") => {
    if (answer) return;
    setAnswer(kind);
    void recordDocSignal(kind, pageId);
  };
  return (
    <footer className="mt-12 grid gap-4 border-t border-border pt-6">
      <div className="flex flex-wrap items-center gap-3" aria-live="polite">
        {answer === null ? (
          <>
            <p className="text-sm font-medium text-strong">Was this page helpful?</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => choose("helpful")} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm text-strong hover:border-brand-500/40", focusRing)}>
                <ThumbsUp className="size-4" aria-hidden />
                Yes
              </button>
              <button type="button" onClick={() => choose("not_helpful")} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm text-strong hover:border-brand-500/40", focusRing)}>
                <ThumbsDown className="size-4" aria-hidden />
                No
              </button>
            </div>
          </>
        ) : answer === "helpful" ? (
          <p className="text-sm text-strong">Thanks. That helps us know which pages work.</p>
        ) : (
          <p className="text-sm text-strong">
            Thanks for saying so. If something here is wrong or missing, tell us in{" "}
            <a href="/app/help?tab=report" className="font-medium text-brand-300 underline underline-offset-4">
              Help & Support › Report a problem
            </a>
            .
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
        <a href="/app/help?tab=answers" onClick={() => void recordDocSignal("help_from_guide", pageId)} className={cn("inline-flex items-center gap-1.5 hover:text-strong", focusRing)}>
          <LifeBuoy className="size-4" aria-hidden />
          Ask in Selestial (signed in)
        </a>
        <a href={markdownHref} className={cn("inline-flex items-center gap-1.5 hover:text-strong", focusRing)}>
          <FileText className="size-4" aria-hidden />
          View as Markdown
        </a>
      </div>
    </footer>
  );
}
