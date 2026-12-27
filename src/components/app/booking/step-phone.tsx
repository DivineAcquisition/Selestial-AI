/**
 * One step of a booking form as a small phone: the company's name and color and the step's own headline, words and button,
 * around the kind of answer it asks for. A picture of the step, not the live page; the preview beside it is that.
 */
import type { CSSProperties, ReactNode } from "react";

import { contrast } from "@/components/booking/theme";
import { Check } from "@/components/icons";
import { cn } from "@/lib/utils";

import { STEP_IDS, type StepId } from "../../../../convex/lib/booking/definition";

/** It is drawn at one size, like a page, then scaled to the width asked for. */
const WIDE = 250;
const TALL = 400;

const line = "rounded-xl shadow-[inset_0_0_0_1.5px_#e2dfe9]";
const Field = ({ label, value }: { label: string; value: string }) => (
  <span className="block">
    <span className="mb-1 block text-[11px] text-[#6d6878]">{label}</span>
    <span className={cn("flex h-9 items-center px-3 text-[13px] text-[#8b8696]", line)}>{value}</span>
  </span>
);

export function StepPhone({ step, title, subtitle, button, company, color, choices, width, active, className }: { step: StepId; title: string; subtitle?: string; button?: string; company: string; color: string; /** What the step offers, by name: sizes or services. */ choices?: readonly string[]; width: number; active?: boolean; className?: string }) {
  const ink = contrast("#ffffff", color) >= 4.5 ? "#ffffff" : "#0b0a11";
  const at = STEP_IDS.indexOf(step);
  const options = (choices?.length ? choices : step === "size" ? ["Small", "Medium", "Large"] : ["First choice", "Second choice", "Third choice"]).slice(0, 3);
  const pick = (
    <span className="grid gap-2">
      {options.map((name, index) => (
        <span key={name} className="flex items-center rounded-xl px-3 py-2.5 text-[13px] font-semibold" style={{ boxShadow: `inset 0 0 0 ${index === 0 ? 2 : 1.5}px ${index === 0 ? color : "#e2dfe9"}`, background: index === 0 ? `color-mix(in srgb, ${color} 9%, white)` : "white" }}>
          <span className="truncate">{name}</span>
        </span>
      ))}
    </span>
  );
  const body: Record<StepId, ReactNode> = {
    location: <Field label="ZIP code" value="Your ZIP" />,
    size: pick,
    service: pick,
    details: (
      <span className="grid gap-2.5">
        <Field label="Name" value="Your name" />
        <Field label="Address" value="Street address" />
      </span>
    ),
    checkout: (
      <span className="grid gap-2">
        <span className={cn("block px-3 py-2.5 text-[13px] font-semibold", line)}>Your clean</span>
        <Field label="How you pay" value="Card" />
      </span>
    ),
    confirmation: (
      <span className="mx-auto grid size-14 place-items-center rounded-full" style={{ background: color, color: ink }}>
        <Check className="size-7" />
      </span>
    ),
  };
  return (
    <span aria-hidden data-fixed-colors className={cn("block shrink-0 bg-[#1b1233] shadow-[0_18px_28px_-18px_rgb(43_24_102/.6)]", className)} style={{ width, padding: width * 0.026, borderRadius: width * 0.13, outline: active ? "3px solid var(--color-brand-500)" : undefined, outlineOffset: active ? 2 : undefined }}>
      <span className="block overflow-hidden bg-white" style={{ height: (TALL * width * 0.948) / WIDE, borderRadius: width * 0.107 }}>
        <span className="block origin-top-left px-4 pt-4 text-left text-[#17102b]" style={{ width: WIDE, height: TALL, transform: `scale(${(width * 0.948) / WIDE})` } as CSSProperties}>
          <span className="flex items-center gap-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-lg text-[12px] font-bold" style={{ background: color, color: ink }}>
              {company.trim().charAt(0).toUpperCase() || "S"}
            </span>
            <span className="truncate text-[13px] font-semibold">{company}</span>
          </span>
          <span className="mt-3 block h-1 rounded-full bg-[#eceaf1]">
            <span className="block h-1 rounded-full" style={{ width: `${((at + 1) / STEP_IDS.length) * 100}%`, background: color }} />
          </span>
          <span className="mt-5 line-clamp-3 block text-[21px] leading-[1.12] font-semibold tracking-[-0.03em]">{title}</span>
          {subtitle ? <span className="mt-1.5 line-clamp-2 block text-[12px] leading-snug text-[#6d6878]">{subtitle}</span> : null}
          <span className="mt-4 block">{body[step]}</span>
          {button && step !== "confirmation" ? (
            <span className="mt-3.5 flex h-11 items-center justify-center truncate rounded-2xl px-3 text-[14px] font-semibold" style={{ background: color, color: ink }}>
              {button}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  );
}
