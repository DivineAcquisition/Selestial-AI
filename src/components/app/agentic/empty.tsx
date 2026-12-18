/**
 * The one empty state: what is empty, in words, and when there is one, the next useful step. Never a row
 * of zeros. `inline` is for a list inside a panel that already has its own frame. `icon` is optional and
 * only decorates: the title always says what is empty.
 */
import type { LucideIcon } from "@/components/icons";

import { Star } from "@/components/app/billing/paywall-art";
import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  detail,
  action,
  icon: Icon,
  inline = false,
  caughtUp = false,
  className,
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  action?: React.ReactNode;
  icon?: LucideIcon;
  inline?: boolean;
  /** Nothing is waiting on the person: a small lavender aura with stars, the ads' mark for "all clear", instead of the icon. */
  caughtUp?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid justify-items-center gap-1 text-center", inline ? "px-1 py-6" : "rounded-2xl border border-dashed border-border bg-card px-5 py-8 in-data-[surface=panel]:border-transparent in-data-[surface=panel]:bg-transparent in-data-[surface=panel]:py-6", className)}>
      {caughtUp ? (
        <span aria-hidden className="relative mb-2 size-12 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#5B2FE0,#8C66FF_50%,#D9CEFF)] shadow-[0_12px_24px_-14px_rgba(91,47,224,0.7)]">
          <Star className="top-[22%] left-[46%] size-5 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.85)]" />
          <Star className="top-[58%] left-[24%] size-2 text-white/85" />
          <Star className="top-[62%] left-[70%] size-1.5 text-white/75" />
        </span>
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
