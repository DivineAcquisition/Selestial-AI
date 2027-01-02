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

/** Drawn by `white-box` in globals.css, so a box written by hand is the same one. */
export const WHITE = "white-box";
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

/** A few ways to look at the same list: a lavender tray, with the one in use a white pill. On a phone it slides sideways. */
export const VIEW_TRAY = "flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-[#ece9f6] p-1 [scrollbar-width:none] dark:bg-white/8";
export const viewPill = (on: boolean) =>
  `inline-flex min-h-8.5 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium tracking-[-0.01em] whitespace-nowrap pointer-coarse:min-h-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 ${on ? "bg-white text-strong shadow-[0_1px_3px_rgb(33_26_53/.18)] dark:bg-white/18" : "text-[#5b5470] hover:text-strong dark:text-muted-foreground"}`;
