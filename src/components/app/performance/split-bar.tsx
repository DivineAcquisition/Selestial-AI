/**
 * One whole, split into the parts it is made of: a bar whose segments add up to the total beside its title, then every
 * part named with its count and its share of that total. A part of zero is listed as zero; a whole of zero draws no bar
 * and gives no shares. Colour is never the only sign of a part: each is named, and open work is hatched as it is in the
 * capacity chart.
 */
import { cn } from "@/lib/utils";

import { count, share } from "./format";

export type Part = { key: string; label: string; value: number; tone: "done" | "partly" | "open" | "ended" | "unknown"; detail?: string };

const TONE: Record<Part["tone"], string> = {
  done: "bg-[#6838ef] dark:bg-[#9a7cf8]",
  partly: "bg-[#c5b2fb] dark:bg-[#5b46a3]",
  open: "bg-[repeating-linear-gradient(135deg,#c95a14_0_2px,transparent_2px_4px)] shadow-[inset_0_0_0_1px_#c95a14] dark:bg-[repeating-linear-gradient(135deg,#e8762c_0_2px,transparent_2px_4px)] dark:shadow-[inset_0_0_0_1px_#e8762c]",
  ended: "bg-[#8b91a0] dark:bg-[#7d8394]",
  unknown: "border border-dashed border-line-strong",
};

const total = (parts: readonly Part[]) => parts.reduce((sum, part) => sum + part.value, 0);

/** The bar alone, for beside figures that are already written out. */
export function PartsBar({ parts, className }: { parts: readonly Part[]; className?: string }) {
  const whole = total(parts);
  return (
    <span aria-hidden data-parts-bar className={cn("flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full", whole === 0 && "bg-surface-secondary", className)}>
      {whole === 0 ? null : parts.filter((part) => part.value > 0).map((part) => <span key={part.key} className={cn("h-full min-w-1 first:rounded-l-full last:rounded-r-full forced-colors:border", TONE[part.tone])} style={{ flex: `${part.value} 1 0%` }} />)}
    </span>
  );
}

export function SplitBar({ parts, whole, format = count }: { parts: readonly Part[]; whole: string; format?: (value: number) => string }) {
  const sum = total(parts);
  return (
    <div data-split-bar>
      <p className="mb-2 type-support text-muted-foreground">
        <span className="font-heading text-xl font-semibold tabular-nums text-strong">{format(sum)}</span> {whole}
      </p>
      <PartsBar parts={parts} className="h-3" />
      <dl className="mt-3 grid gap-x-6 gap-y-3 @md/main:grid-cols-2 @4xl/main:grid-cols-4">
        {parts.map((part) => (
          <div key={part.key} className="min-w-0">
            <dt className="flex items-center gap-1.5 type-meta text-muted-foreground">
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-[3px]", TONE[part.tone])} />
              {part.label}
            </dt>
            <dd className="font-heading text-lg font-semibold tabular-nums text-strong">
              {format(part.value)}
              {sum > 0 ? <span className="ml-1.5 type-meta font-normal text-muted-foreground">{share(part.value, sum, 0)}</span> : null}
            </dd>
            {part.detail ? <dd className="type-meta text-muted-foreground">{part.detail}</dd> : null}
          </div>
        ))}
      </dl>
    </div>
  );
}
