"use client";

import { useId, useState } from "react";

import { CopyButton } from "@/components/app/marketing/shared";
import { cn } from "@/lib/utils";

/** A code sample with a copy button. Samples hold placeholders only, never a real key or secret. */
export function CodeBlock({ code, label, className }: { code: string; label?: string; className?: string }) {
  return (
    <figure className={cn("min-w-0 overflow-hidden rounded-xl border border-[#2a2142] bg-[#17112b]", className)}>
      <figcaption className="flex items-center justify-between gap-2 border-b border-[#2a2142] px-3 py-1.5">
        <span className="text-xs font-medium text-[#c9bdf5]">{label ?? "Example"}</span>
        <CopyButton value={code} label="Copy" className="border-[#3a2f5c] bg-[#221a3a] text-[#eee8ff] hover:border-[#b39eff]" />
      </figcaption>
      <pre tabIndex={0} className="overflow-x-auto p-4 text-[13px] leading-relaxed text-[#eee8ff] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#b39eff]">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

/** Several samples of the same request, one language at a time. */
export function CodeTabs({ samples }: { samples: readonly { label: string; text: string }[] }) {
  const [active, setActive] = useState(0);
  const id = useId();
  if (samples.length === 1) return <CodeBlock code={samples[0].text} label={samples[0].label} />;
  return (
    <div className="grid gap-2">
      <div role="tablist" aria-label="Language" className="flex gap-1">
        {samples.map((sample, index) => (
          <button
            key={sample.label}
            id={`${id}-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            aria-controls={`${id}-panel`}
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const next = (active + (event.key === "ArrowRight" ? 1 : samples.length - 1)) % samples.length;
              setActive(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
            className={cn(
              "rounded-lg px-3 py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]",
              index === active ? "bg-[#eee8ff] text-[#5126c7]" : "text-[#667085] hover:text-[#211a35]",
            )}
          >
            {sample.label}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${active}`}>
        <CodeBlock code={samples[active].text} label={samples[active].label} />
      </div>
    </div>
  );
}
