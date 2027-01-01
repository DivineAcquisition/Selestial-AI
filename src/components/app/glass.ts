/**
 * White Glass, the one look of the app (the owner's choice, January 1, 2027; docs/design-system/11-white-glass.md).
 *
 *  - Every box is the same white box (WHITE). One that is itself a press is PRESS.
 *  - The thing to do next wears the thin violet outline (TRACE): one box on a screen, two at most.
 *  - One filled button. Violet is for it, for the figure and for what needs a person; red only for what failed or is late.
 *  - Said once: no second sentence, badge or color for the same fact.
 *
 * Only class names, so a page drawn on the server can use them. The parts made of them are in white-glass.tsx.
 */
import { cn } from "@/lib/utils";

export const WHITE = "border border-white bg-white/75 shadow-[0_0_0_1px_rgb(33_26_53/.075),0_14px_26px_-22px_rgb(33_26_53/.34)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[.045] dark:shadow-none";
export const TRACE = "shadow-[0_0_0_1.5px_var(--color-brand-500),0_14px_26px_-22px_rgb(33_26_53/.34)] dark:border-transparent dark:shadow-[0_0_0_1.5px_var(--color-brand-400)]";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
/** A white box that is itself a press. */
export const PRESS = cn(WHITE, FOCUS, "transition-[transform,background-color] hover:-translate-y-px hover:bg-white motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:hover:bg-white/[.08]");

/** A page's headline: 26px on a phone, 32px on a computer. */
export const BIG = "font-heading text-[1.625rem] leading-[1.08] font-semibold tracking-[-0.04em] text-balance text-strong @2xl/main:text-[2rem]";
/** The violet an amount, a time or a day is written in: what a box is about. */
export const FIGURE = "text-figure dark:text-brand-200";

/** A sheet of paper: solid white, squarer than a box. */
export const PAPER = "rounded-2xl border border-paper-edge bg-white shadow-[0_22px_40px_-32px_rgb(33_26_53/.42),0_2px_6px_-4px_rgb(33_26_53/.14)] dark:border-white/10 dark:bg-white/[.06] dark:shadow-none";
/** The tear across a paper. */
export const TEAR = "border-t-2 border-dashed border-tear dark:border-brand-400/40";

/** Someone's initials, in the violet family with their own dark ink. */
export const FACES = [
  "bg-[linear-gradient(145deg,#d8d0ff,#a694fb)] text-[#3a2391]",
  "bg-[linear-gradient(145deg,#d8deff,#9aa9fa)] text-[#213288]",
  "bg-[linear-gradient(145deg,#eed9ff,#cb9bf6)] text-[#5a1d8a]",
  "bg-[linear-gradient(145deg,#ece6ff,#c6b8ff)] text-[#44309c]",
  "bg-[linear-gradient(145deg,#d9caf7,#9c7fdf)] text-[#2c1466]",
] as const;

/** A business's, dark enough for white letters. */
export const SQUARES = [
  "bg-[linear-gradient(145deg,#8f6cf9,#5a2bdc)]",
  "bg-[linear-gradient(145deg,#6f7ef0,#3f49c4)]",
  "bg-[linear-gradient(145deg,#a868e0,#7a30b8)]",
  "bg-[linear-gradient(145deg,#7d5cf0,#3d1aa8)]",
  "bg-[linear-gradient(145deg,#8a72ea,#5438b8)]",
] as const;

/** The clear violet sheet Approvals wore before White Glass. Going: nothing new may use it (white-glass.test.ts). */
export const GLASS =
  "border border-white/80 bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.24),transparent_70%),linear-gradient(155deg,rgb(255_255_255/.94),rgb(238_232_255/.8))] shadow-[inset_0_1px_0_#fff,0_0_0_1px_rgb(104_56_239/.13),0_22px_34px_-26px_rgb(74_32_200/.5)] backdrop-blur-xl dark:border-white/10 dark:bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.3),transparent_70%),linear-gradient(155deg,rgb(34_29_52/.96),rgb(26_21_44/.94))] dark:shadow-[inset_0_1px_0_rgb(255_255_255/.14)]";
export const PLATE = "rounded-2xl bg-white/75 ring-1 ring-brand-500/12 dark:bg-white/8 dark:ring-white/10";
