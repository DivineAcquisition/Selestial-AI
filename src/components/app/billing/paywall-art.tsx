/**
 * The paywall's art, in the look of Selestial's lavender ads: a soft lavender aura with a few small four-point stars,
 * a near-black headline with a violet gradient second line, and a small eyebrow with a violet square.
 * Dark mode uses the ads' dark aura. Purely visual: the words and the next step come from the caller.
 * Everything is drawn in CSS and SVG, so it scales, stays sharp and loads nothing.
 */
import { cn } from "@/lib/utils";

/** Each agent's second line: what it does, never a promised figure. */
export const ART_OF: Record<string, string> = {
  sales: "never missing a lead",
  dispatch: "covering every call-out",
  recruiter: "hiring before you're short",
  retention: "bringing customers back",
  "customer-care": "answering every client",
  marketing: "staying top of mind",
  quality: "every visit done right",
  prospector: "landing the big accounts",
  team: "growing the team",
  plan: "doing more with your team",
};

/** A four-point star, as in the ads' sparkles. */
export function Star({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("absolute", className)}>
      <path
        d="M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** A few stars, large to small, sparse: the aura does the work. */
export const STARS = [
  "left-[58%] top-[30%] size-12 text-white drop-shadow-[0_0_18px_rgba(255,255,255,0.75)] sm:size-14",
  "left-[38%] top-[56%] size-5 text-white/90 drop-shadow-[0_0_10px_rgba(255,255,255,0.6)]",
  "left-[74%] top-[62%] size-3 text-white/80",
  "left-[24%] top-[24%] size-2.5 text-white/70",
];

export const AURA_LIGHT =
  "radial-gradient(45% 70% at 8% 20%,#5B2FE0 0%,rgba(91,47,224,.7) 35%,transparent 75%),radial-gradient(45% 60% at 92% 15%,#EFE9FF 0%,rgba(230,221,255,.85) 40%,transparent 80%),radial-gradient(60% 60% at 45% 95%,#241668 0%,rgba(36,22,104,.6) 50%,transparent 85%),linear-gradient(135deg,#8C66FF,#C9B6FF 55%,#E6DDFF)";
export const AURA_DARK =
  "radial-gradient(38% 55% at 56% 32%,rgba(76,52,214,.95) 0%,rgba(52,34,160,.6) 45%,transparent 78%),radial-gradient(22% 60% at 104% 22%,#D6C9FF 0%,rgba(168,140,255,.75) 40%,transparent 85%),radial-gradient(30% 40% at 100% 100%,rgba(110,72,240,.55) 0%,transparent 80%),linear-gradient(90deg,#06051A 0%,#0C0A2A 45%,#120E3A 100%)";

/** The ads' aura: drawn large, blurred, inside a clipped box. */
export function Aura({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("relative isolate overflow-hidden", className)}>
      <div
        aria-hidden
        className="absolute -inset-[10%] -z-10 blur-[34px] dark:hidden"
        style={{ background: AURA_LIGHT }}
      />
      <div
        aria-hidden
        className="absolute -inset-[10%] -z-10 hidden blur-[34px] dark:block"
        style={{ background: AURA_DARK }}
      />
      {children}
    </div>
  );
}

export function PaywallArt({
  subject,
  eyebrow,
  phrase,
  title,
  headingId,
  level = "h2",
  compact = false,
  children,
}: {
  subject: string;
  eyebrow: string;
  phrase?: string;
  title?: string;
  headingId?: string;
  level?: "h1" | "h2";
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const Heading = level;
  const art = (
    <Aura
      className={cn(
        compact
          ? "h-40 sm:h-44"
          : "h-40 rounded-xl sm:h-56 md:h-full md:min-h-[22rem]",
      )}
    >
      {STARS.map((star) => (
        <Star key={star} className={star} />
      ))}
    </Aura>
  );
  return (
    <div
      data-paywall-art
      className={cn(
        "relative overflow-hidden",
        // In a dialog the panel sits flat on the dialog's own surface; on a page it is its own card.
        compact
          ? "grid"
          : "grid gap-4 rounded-2xl bg-gradient-to-b from-[#FCFBFF] to-[#F7F5FC] p-3 text-[#100D1C] [clip-path:inset(0_round_1rem)] ring-1 ring-[#7B57FA]/15 md:grid-cols-[1.05fr_0.95fr] dark:from-[#0C0A1E] dark:to-[#0A0918] dark:text-white dark:ring-white/10",
      )}
    >
      {compact ? art : null}
      <div
        className={cn(
          "grid content-start gap-3",
          compact ? "px-6 pt-5" : "order-2 p-4 sm:p-6 md:order-1 md:py-8",
        )}
      >
        <p className="inline-flex items-center gap-2 justify-self-start text-xs font-semibold tracking-wide text-[#5E5872] uppercase dark:text-white/70">
          <span
            aria-hidden
            className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E]"
          />
          {eyebrow}
        </p>
        <Heading
          id={headingId}
          className="font-heading leading-[1.04] font-bold tracking-tight"
        >
          <span
            className={cn(
              "block",
              compact ? "text-2xl" : "text-[1.9rem] sm:text-[2.4rem]",
            )}
          >
            The art of
          </span>
          <span
            className={cn(
              "block bg-[linear-gradient(95deg,#9C7DFF,#6A43F0_45%,#3E2A9E)] bg-clip-text pb-1 text-transparent dark:bg-[linear-gradient(95deg,#D6CCFF,#9A88FC_50%,#7B57FA)]",
              compact ? "text-2xl" : "text-[1.9rem] sm:text-[2.4rem]",
            )}
          >
            {phrase ?? ART_OF[subject] ?? "doing more"}.
          </span>
          {title ? <span className="sr-only">. {title}</span> : null}
        </Heading>
        {title ? (
          <p aria-hidden className="text-base font-semibold">
            {title}
          </p>
        ) : null}
        {children}
      </div>
      {compact ? null : <div className="order-1 md:order-2">{art}</div>}
    </div>
  );
}

/**
 * A slim strip in the ads' dark aura with a few stars, for plan moments that sit inside a page: credits running low,
 * the early-user price, an upgrade that just went through, the Recruiter plan's scope. Always dark, so white text
 * reads the same in both themes.
 */
export function AuraStrip({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cn("relative isolate overflow-hidden rounded-2xl text-white ring-1 ring-white/10", className)}>
      <div aria-hidden className="absolute -inset-[30%] -z-10 blur-[24px]" style={{ background: AURA_DARK }} />
      {/* The stars keep to the strip's right margin (callers leave pr-12), clear of its words and button. */}
      <Star className="top-2.5 right-3 size-4 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.8)]" />
      <Star className="right-5 bottom-3 size-2 text-white/80" />
      <Star className="top-1/2 right-8 size-1.5 text-white/60" />
      <div className="relative">{children}</div>
    </div>
  );
}

/** The button that sits on an aura strip: white, so it reads on the dark aura. */
export const AURA_BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-white px-3.5 text-sm font-semibold text-[#2A1C78] shadow-sm hover:bg-[#F3EFFF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
