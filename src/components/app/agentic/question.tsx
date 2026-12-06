"use client";

/**
 * One focused question at a time, for information the current task really needs: a short title, compact
 * controls (choice cards, chips, a small field), and, only when the answer is genuinely optional,
 * "Decide later" with what leaving it open prevents. Chat can answer the same question.
 */
import { useId } from "react";

import { cn } from "@/lib/utils";

export function FocusedQuestion({
  title,
  children,
  onDecideLater,
  laterConsequence,
  chatHint = "Or just tell me in the message box.",
  headingId,
  className,
}: {
  title: string;
  /** The heading's id, when a control inside needs to be labelled by it. */
  headingId?: string;
  children: React.ReactNode;
  /** Offer only when nothing essential depends on the answer now. */
  onDecideLater?: () => void;
  /** What an unanswered question prevents, specifically: "You'll need this before you can publish." */
  laterConsequence?: string;
  /** Null hides the chat hint where there is no chat beside the question. */
  chatHint?: string | null;
  className?: string;
}) {
  const auto = useId();
  const id = headingId ?? auto;
  return (
    <section aria-labelledby={id} className={cn("grid gap-3 rounded-2xl border border-brand-500/20 bg-card p-4 shadow-sm motion-safe:animate-in motion-safe:fade-in-0", className)}>
      <h3 id={id} className="text-sm font-semibold text-strong">
        {title}
      </h3>
      {children}
      {chatHint || onDecideLater ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {chatHint ? <span>{chatHint}</span> : null}
          {onDecideLater ? (
            <button type="button" onClick={onDecideLater} className="font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
              Decide later
            </button>
          ) : null}
        </div>
      ) : null}
      {onDecideLater && laterConsequence ? <p className="text-xs text-muted-foreground">{laterConsequence}</p> : null}
    </section>
  );
}
