"use client";

import { Check, Copy, Printer } from "@/components/icons";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";
import { toolButton } from "@/components/resources/styles";
import { trackResource } from "@/lib/resources/analytics";
import type { ResourceId } from "@/lib/resources/content";
import { cn } from "@/lib/utils";

/** Copies text and says so. If the browser refuses, it says that instead. */
export function CopyButton({ resource, text, label, className }: { resource: ResourceId; text: string | (() => string); label: string; className?: string }) {
  const { state, copied, copy } = useCopy(2500);
  const press = async () => {
    if (await copy(typeof text === "string" ? text : text())) trackResource("resource_copied", resource);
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
