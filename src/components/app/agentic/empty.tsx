/**
 * The one empty state: what is empty, in words, and when there is one, the next useful step. Never a row
 * of zeros. `inline` is for a list inside a panel that already has its own frame.
 */
import { cn } from "@/lib/utils";

export function EmptyState({ title, detail, action, inline = false, className }: { title: React.ReactNode; detail?: React.ReactNode; action?: React.ReactNode; inline?: boolean; className?: string }) {
  return (
    <div className={cn("grid justify-items-center gap-1 text-center", inline ? "px-1 py-6" : "rounded-2xl border border-dashed border-border bg-card px-5 py-8", className)}>
      <p className={cn("text-sm", detail || action ? "font-medium text-strong" : "text-muted-foreground")}>{title}</p>
      {detail ? <div className="max-w-prose text-xs text-muted-foreground">{detail}</div> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
