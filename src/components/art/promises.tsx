/** Four promises about your records, drawn as one line: a key, a house that locks, a trail of steps, a bell kept quiet. */
import { cn } from "@/lib/utils";

export type PromiseArea = "permissions" | "access" | "audit" | "messaging";

/** Every one enters and leaves level at y = 170, so side by side they are a single line. `mark` is what sits on it. */
const DRAWING: Record<PromiseArea, { d: string; mark?: string }> = {
  permissions: { d: "M0 170H84C104 170 106 156 106 134A34 34 0 1 1 140 100A34 34 0 0 1 106 134M140 100H236V126H214V100M236 100C262 100 244 170 270 170H320" },
  access: { d: "M0 170H70V92L160 28L250 92V170H320", mark: "M132 170V122A28 28 0 0 1 188 122V170M160 132V148" },
  audit: { d: "M0 170C40 170 40 128 74 128S104 152 138 152S168 90 202 90S232 48 262 48C300 48 274 170 320 170", mark: "M74 128V112M138 152V136M202 90V74M262 48V32" },
  messaging: { d: "M0 170H84C104 170 106 148 106 112A54 54 0 0 1 214 112C214 148 216 170 236 170H320", mark: "M142 170A18 18 0 0 0 178 170M92 42L230 178" },
};

export function PromiseDrawing({ promise, first, last, className }: { promise: PromiseArea; first: boolean; last: boolean; className?: string }) {
  const { d, mark } = DRAWING[promise];
  const past = `${first ? "M-2400 170H0" : ""}${last ? "M320 170H2720" : ""}`;
  return (
    <svg viewBox="0 10 320 180" aria-hidden focusable="false" className={cn("block overflow-visible text-[#6838ef]", className)} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {[d, mark].map((path, i) => (path ? <path key={i} d={path} strokeWidth="13" opacity=".14" /> : null))}
      {[d, mark].map((path, i) => (path ? <path key={i} d={path} strokeWidth="7" /> : null))}
      {/* Off both sides of the page where they stand side by side; on a phone they are stacked, each on its own. */}
      {past ? <path d={past} strokeWidth="7" className="max-lg:hidden" /> : null}
    </svg>
  );
}
