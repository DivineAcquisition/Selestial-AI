"use client";

import { Check, Copy, Printer } from "@/components/icons";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";
import { trackResource } from "@/lib/resources/analytics";
import type { ResourceId } from "@/lib/resources/content";
import { cn } from "@/lib/utils";

/** The tools' own button: solid, at least 44px tall, for a thumb. */
export const toolButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] print:hidden [&_svg]:size-[18px] [&_svg]:shrink-0";
export const solidTool = "bg-[#1a1430] text-white hover:bg-[#33294f]";
export const quietTool = "bg-white text-strong ring-1 ring-[#1a1430]/15 hover:bg-[#f4f0ff]";

/** Copies text and says so. If the browser refuses, it says that instead. */
export function CopyButton({ resource, text, label, className }: { resource: ResourceId; text: () => string; label: string; className?: string }) {
  const { state, copied, copy } = useCopy(2500);
  const press = async () => {
    if (await copy(text())) trackResource("resource_copied", resource);
  };
  return (
    <button type="button" onClick={() => void press()} className={cn(toolButton, className)}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copiedLabel(state, label)}</span>
    </button>
  );
}

export function PrintButton({ resource, label = "Print", className }: { resource: ResourceId; label?: string; className?: string }) {
  const press = () => {
    trackResource("resource_printed", resource);
    window.print();
  };
  return (
    <button type="button" onClick={press} className={cn(toolButton, className)}>
      <Printer aria-hidden />
      {label}
    </button>
  );
}
