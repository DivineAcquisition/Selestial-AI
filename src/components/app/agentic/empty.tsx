/**
 * The one empty state: what is empty, in words, and when there is one, the next useful step. Never a row
 * of zeros. `inline` is for a list inside a panel that already has its own frame. `icon` is optional and
 * only decorates: the title always says what is empty.
 */
import type { LucideIcon } from "@/components/icons";

import { AllClearIcon, SPOT_ART, type SpotArt } from "@/components/brand/illustrations";
import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  detail,
  action,
  icon: Icon,
  inline = false,
  caughtUp = false,
  art,
  className,
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  action?: React.ReactNode;
  icon?: LucideIcon;
  inline?: boolean;
  /** Nothing is waiting on the person: Selestial's own all-clear illustration (components/brand/illustrations.tsx) instead of the icon. */
  caughtUp?: boolean;
  /** One of Selestial's spot illustrations (components/brand/illustrations.tsx) by meaning, in place of the icon. */
  art?: SpotArt;
  className?: string;
}) {
  return (
    <div className={cn("grid justify-items-center gap-1 text-center", inline ? "px-1 py-6" : "rounded-2xl white-box px-5 py-8 in-data-[surface=panel]:border-transparent in-data-[surface=panel]:bg-transparent in-data-[surface=panel]:shadow-none in-data-[surface=panel]:py-6", className)}>
      {caughtUp || art ? (
        (() => {
          const Art = art ? SPOT_ART[art] : AllClearIcon;
          return <Art className="mb-1 size-24" />;
        })()
      ) : Icon ? (
        <span className="mb-2 grid size-10 place-items-center rounded-xl border border-border bg-muted/60 text-muted-foreground">
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
      <p className={cn("text-sm", detail || action ? "font-medium text-strong" : "text-muted-foreground")}>{title}</p>
      {detail ? <div className="max-w-prose text-xs text-muted-foreground">{detail}</div> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
