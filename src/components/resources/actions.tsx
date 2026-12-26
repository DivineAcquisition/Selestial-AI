"use client";

import { Check, Copy, Printer } from "@/components/icons";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";
import { cn } from "@/lib/utils";

/** The tools' own button: solid, at least 44px tall, for a thumb. */
export const toolButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] print:hidden [&_svg]:size-[18px] [&_svg]:shrink-0";
export const solidTool = "bg-[#1a1430] text-white hover:bg-[#33294f]";
export const quietTool = "bg-white text-strong ring-1 ring-[#1a1430]/15 hover:bg-[#f4f0ff]";

/** Copies text and says so. If the browser refuses, it says that instead. */
export function CopyButton({ text, label, className }: { text: () => string; label: string; className?: string }) {
  const { state, copied, copy } = useCopy(2500);
  return (
    <button type="button" onClick={() => void copy(text())} className={cn(toolButton, className)}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copiedLabel(state, label)}</span>
    </button>
  );
}

export function PrintButton({ label = "Print", className }: { label?: string; className?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={cn(toolButton, className)}>
      <Printer aria-hidden />
      {label}
    </button>
  );
}
