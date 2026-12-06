"use client";

/**
 * A value that can follow a shared fact (company settings, an approved service or agreement) or be
 * customized for one workflow. It always says which, offers "Customize" to make an explicit override,
 * and "Use the shared value" to go back. The shared value is never edited from here: its own page owns it.
 */
import Link from "next/link";

import { RotateCcw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ORIGIN_WORDS, type ValueOrigin } from "@/lib/app/agentic";
import { cn } from "@/lib/utils";

const ORIGIN_CLASS: Record<ValueOrigin, string> = {
  company: "border-border bg-muted text-muted-foreground",
  approved: "border-success/40 bg-success/8 text-success-foreground",
  suggested: "border-dashed border-brand-500/50 bg-brand-500/5 text-brand-300",
  custom: "border-brand-500/40 bg-brand-500/10 text-brand-300",
};

/** The origin chip on its own, for a value that cannot be overridden here. */
export function OriginChip({ origin, from, className }: { origin: ValueOrigin; from?: string; className?: string }) {
  return (
    <span className={cn("inline-flex max-w-full items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium", ORIGIN_CLASS[origin], className)}>
      <span className="truncate">
        {ORIGIN_WORDS[origin]}
        {from ? ` · ${from}` : ""}
      </span>
    </span>
  );
}

export function InheritedField({
  label,
  shared,
  sharedFrom,
  sharedHref,
  origin,
  editing,
  onCustomize,
  onRestore,
  disabled,
  children,
}: {
  label: string;
  /** The shared value, in words. */
  shared: React.ReactNode;
  /** Where the shared value lives, such as "Business & hours". */
  sharedFrom: string;
  /** Where to change the shared value for everyone. */
  sharedHref?: string;
  origin: ValueOrigin;
  /** True while this workflow has its own value; the editor (children) is then shown. */
  editing: boolean;
  onCustomize: () => void;
  onRestore: () => void;
  disabled?: boolean;
  /** The control for this workflow's own value. */
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-background p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-strong">{label}</p>
        <OriginChip origin={origin} from={origin === "custom" ? undefined : sharedFrom} />
      </div>
      {editing ? (
        <>
          {children}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>
              Shared value: <span className="text-strong">{shared}</span> ({sharedFrom}). Changes there won&apos;t reach this one.
            </span>
            {!disabled ? (
              <Button type="button" size="xs" variant="ghost" onClick={onRestore}>
                <RotateCcw aria-hidden /> Use the shared value
              </Button>
            ) : null}
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-strong">{shared}</p>
          <span className="flex flex-wrap items-center gap-2">
            {sharedHref ? (
              <Link href={sharedHref} className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
                Change for everything
              </Link>
            ) : null}
            {!disabled ? (
              <Button type="button" size="xs" variant="outline" onClick={onCustomize}>
                Customize here
              </Button>
            ) : null}
          </span>
        </div>
      )}
    </div>
  );
}
