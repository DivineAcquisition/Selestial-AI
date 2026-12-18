/**
 * The paywall's art, in the look of Selestial's statue ads: a near-black page with a violet glow, one classical bust
 * drawn as a line engraving, a violet brush stroke across it, and "the art of (…)" set in violet. It is always dark,
 * whatever the app's theme, like the ads. Purely visual: the words and the next step come from the caller.
 *
 * The busts are line engravings of public-domain sculpture photographs, made for Selestial's ads
 * (public/brand/engravings/README.md lists each source). Until a bust is there, the panel shows the glow and the stroke.
 */
import { useState } from "react";

import { cn } from "@/lib/utils";

/** Each agent's line in the ads' voice: "the art of (…)". What the agent does, never a promised figure. */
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

/** Which engraved bust stands for each agent (public/brand/engravings). */
export const BUST: Record<string, string> = {
  sales: "epikouros",
  dispatch: "herodotos",
  recruiter: "roman-bust",
  retention: "chrysippos",
  "customer-care": "philosopher",
  marketing: "epikouros",
  quality: "herodotos",
  prospector: "atlas",
  team: "the-thinker",
  plan: "philosopher",
};

/** The violet brush stroke: a drawn band with dry, broken ends, as in the ads. */
export function BrushStroke({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 70"
      preserveAspectRatio="none"
      aria-hidden
      className={className}
    >
      <defs>
        <filter id="paywall-brush" x="-5%" y="-40%" width="110%" height="180%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.035 0.9"
            numOctaves="3"
            seed="7"
            result="grain"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="grain"
            scale="14"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <linearGradient id="paywall-brush-fill" x1="0" x2="1">
          <stop offset="0" stopColor="#8f7cff" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="#9a88ff" />
          <stop offset="1" stopColor="#8470f5" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <g filter="url(#paywall-brush)" fill="url(#paywall-brush-fill)">
        <path d="M8 22 C120 12 260 16 420 12 C500 10 560 14 592 18 L594 50 C520 56 430 54 300 58 C190 60 90 56 6 52 Z" />
        <path
          d="M2 30 h22 v14 h-22 z M574 24 h24 v10 h-24 z M30 54 h80 v6 h-80 z"
          opacity="0.7"
        />
      </g>
    </svg>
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
  const [bustMissing, setBustMissing] = useState(false);
  const bust = BUST[subject] ?? "epikouros";
  return (
    <div
      data-paywall-art
      className={cn(
        "relative isolate overflow-hidden rounded-2xl bg-[#07060c] text-white ring-1 ring-white/10",
        compact || bustMissing
          ? "grid gap-0"
          : "grid gap-0 md:grid-cols-[1.1fr_0.9fr]",
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_55%_at_70%_85%,rgba(104,56,239,0.38),transparent_70%),radial-gradient(40%_40%_at_10%_0%,rgba(104,56,239,0.16),transparent_70%)]"
      />
      <div
        className={cn(
          "relative grid content-start gap-3 p-6",
          compact ? "pb-2 sm:px-7 sm:pt-7" : "sm:p-8 md:py-10",
        )}
      >
        <p className="inline-flex items-center gap-2 justify-self-start rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-medium text-white/85">
          <span
            aria-hidden
            className="size-2 rounded-[3px] bg-gradient-to-br from-[#b3a4ff] to-[#6838ef]"
          />
          {eyebrow}
        </p>
        <Heading
          id={headingId}
          className="font-heading leading-none tracking-tight"
        >
          <span className="block text-lg font-semibold text-white sm:text-xl">
            the art of
          </span>
          <span
            className={cn(
              "mt-1 block font-semibold text-[#a594ff]",
              compact
                ? "text-[1.7rem] leading-[1.05] sm:text-[2rem]"
                : "text-[2rem] leading-[1.02] sm:text-[2.6rem]",
            )}
          >
            ({phrase ?? ART_OF[subject] ?? "doing more"})
          </span>
          {title ? <span className="sr-only">. {title}</span> : null}
        </Heading>
        {title ? (
          <p aria-hidden className="text-base font-semibold text-white">
            {title}
          </p>
        ) : null}
        {children}
      </div>
      {/* Without its engraving the art column would be an empty band with a stroke across nothing: leave it out. */}
      {!bustMissing ? (
        <div
          className={cn(
            "relative flex items-end justify-center overflow-hidden",
            compact
              ? "h-44 sm:h-52"
              : "h-56 sm:h-72 md:h-auto md:min-h-[22rem]",
          )}
        >
          {
            // A plain image: the engraving is a static file, drawn as it is, on the black of the panel.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/brand/engravings/${bust}.webp`}
              alt=""
              onError={() => setBustMissing(true)}
              className={cn(
                "relative h-full w-auto max-w-none object-contain object-bottom mix-blend-screen",
                compact
                  ? "translate-y-6"
                  : "md:absolute md:bottom-0 md:h-[95%]",
              )}
            />
          }
          <BrushStroke
            className={cn(
              "absolute left-1/2 w-[78%] -translate-x-1/2 drop-shadow-[0_0_18px_rgba(124,98,255,0.45)]",
              compact ? "top-[38%] h-10" : "top-[36%] h-12 md:top-[38%]",
            )}
          />
        </div>
      ) : null}
    </div>
  );
}
