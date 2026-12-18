/**
 * Selestial's own spot illustrations, drawn for the app in the look of the lavender ad renders: soft white and
 * lavender forms, a violet accent, a gentle shadow and a few four-point stars. Pure SVG, so they stay sharp, follow
 * no network, and read the same in both themes. Decorative only: every one is aria-hidden, and the words beside it
 * say what it means.
 */
import { useId } from "react";

import { cn } from "@/lib/utils";

const STAR = "M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z";

function Sparkle({ x, y, size, fill, opacity = 1 }: { x: number; y: number; size: number; fill: string; opacity?: number }) {
  return <path d={STAR} transform={`translate(${x} ${y}) scale(${size / 24})`} fill={fill} opacity={opacity} />;
}

/**
 * "Nothing is waiting on you": an empty tray with its work done, a violet check medallion lifted above it, and stars.
 */
export function AllClearIcon({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 120 120" aria-hidden className={cn("size-20", className)}>
      <defs>
        <linearGradient id={`${id}-tray`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#DCD0FF" />
        </linearGradient>
        <linearGradient id={`${id}-tray-side`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#C9B8FF" />
          <stop offset="1" stopColor="#9C7DFF" />
        </linearGradient>
        <linearGradient id={`${id}-coin`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#B49BFF" />
          <stop offset="0.55" stopColor="#7B57FA" />
          <stop offset="1" stopColor="#4B2BC9" />
        </linearGradient>
        <radialGradient id={`${id}-shine`} cx="0.35" cy="0.25" r="0.6">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.65" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-shadow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#3A26B0" stopOpacity="0.28" />
          <stop offset="1" stopColor="#3A26B0" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* Ground shadow */}
      <ellipse cx="60" cy="104" rx="40" ry="7" fill={`url(#${id}-shadow)`} />
      {/* The tray, seen from slightly above: a rim, an inner well and a front face */}
      <path d="M18 70 L30 52 H90 L102 70 Z" fill={`url(#${id}-tray-side)`} />
      <path d="M34 56 H86 L94 68 H26 Z" fill="#EFE9FF" />
      <path d="M18 70 H102 V90 Q102 98 94 98 H26 Q18 98 18 90 Z" fill={`url(#${id}-tray)`} />
      <path d="M44 70 Q46 80 60 80 Q74 80 76 70" fill="none" stroke="#C9B8FF" strokeWidth="3" strokeLinecap="round" />
      {/* The medallion, lifted above the tray */}
      <circle cx="60" cy="38" r="22" fill={`url(#${id}-coin)`} />
      <circle cx="60" cy="38" r="22" fill={`url(#${id}-shine)`} />
      <circle cx="60" cy="38" r="21" fill="none" stroke="#FFFFFF" strokeOpacity="0.35" strokeWidth="1.5" />
      <path d="M50 38.5 L57 45.5 L71 31" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      {/* Stars */}
      <Sparkle x={88} y={14} size={14} fill="#7B57FA" />
      <Sparkle x={20} y={26} size={9} fill="#9C7DFF" opacity={0.85} />
      <Sparkle x={98} y={44} size={7} fill="#C9B8FF" />
      <Sparkle x={12} y={52} size={6} fill="#C9B8FF" opacity={0.9} />
    </svg>
  );
}

/** "This page couldn't load": a page card whose connection came apart, the two ends of the cable apart, with stars. */
export function OfflineArt({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 240 200" aria-hidden className={cn("h-auto w-full max-w-[260px]", className)}>
      <defs>
        <linearGradient id={`${id}-page`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#EFE9FF" />
        </linearGradient>
        <linearGradient id={`${id}-plug`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#B49BFF" />
          <stop offset="1" stopColor="#5B2FE0" />
        </linearGradient>
        <radialGradient id={`${id}-shadow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#241668" stopOpacity="0.3" />
          <stop offset="1" stopColor="#241668" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="120" cy="182" rx="88" ry="10" fill={`url(#${id}-shadow)`} />
      {/* The page, tilted */}
      <g transform="rotate(-6 120 90)">
        <rect x="58" y="22" width="124" height="142" rx="16" fill={`url(#${id}-page)`} />
        <rect x="58" y="22" width="124" height="30" rx="16" fill="#C9B8FF" />
        <rect x="58" y="38" width="124" height="14" fill="#C9B8FF" />
        <circle cx="74" cy="37" r="4" fill="#FFFFFF" />
        <circle cx="86" cy="37" r="4" fill="#FFFFFF" opacity="0.8" />
        <circle cx="98" cy="37" r="4" fill="#FFFFFF" opacity="0.6" />
        <rect x="74" y="66" width="70" height="8" rx="4" fill="#DCD0FF" />
        <rect x="74" y="82" width="92" height="8" rx="4" fill="#E6DDFF" />
        <rect x="74" y="98" width="56" height="8" rx="4" fill="#E6DDFF" />
      </g>
      {/* The cable, in two pieces with a gap between them */}
      <path d="M14 150 C40 150 52 132 78 132" fill="none" stroke="#7B57FA" strokeWidth="6" strokeLinecap="round" />
      <rect x="76" y="120" width="26" height="24" rx="6" fill={`url(#${id}-plug)`} />
      <rect x="102" y="125" width="9" height="4" rx="2" fill="#4B2BC9" />
      <rect x="102" y="135" width="9" height="4" rx="2" fill="#4B2BC9" />
      <rect x="136" y="120" width="26" height="24" rx="6" fill={`url(#${id}-plug)`} />
      <path d="M162 132 C188 132 198 150 226 150" fill="none" stroke="#7B57FA" strokeWidth="6" strokeLinecap="round" />
      {/* Sparks in the gap */}
      <path d="M118 112 L122 120 M128 110 L126 119 M114 146 L120 140 M130 148 L126 141" stroke="#9C7DFF" strokeWidth="3" strokeLinecap="round" />
      <Sparkle x={190} y={20} size={20} fill="#7B57FA" />
      <Sparkle x={30} y={40} size={12} fill="#9C7DFF" opacity={0.85} />
      <Sparkle x={206} y={92} size={9} fill="#C9B8FF" />
      <Sparkle x={22} y={100} size={7} fill="#C9B8FF" />
    </svg>
  );
}

/** "This isn't available": a page card with its corner folded, a magnifying glass finding nothing on it, and stars. */
export function MissingArt({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 240 200" aria-hidden className={cn("h-auto w-full max-w-[260px]", className)}>
      <defs>
        <linearGradient id={`${id}-page`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#EFE9FF" />
        </linearGradient>
        <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#B49BFF" />
          <stop offset="1" stopColor="#4B2BC9" />
        </linearGradient>
        <radialGradient id={`${id}-lens`} cx="0.35" cy="0.3" r="0.7">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="1" stopColor="#E6DDFF" stopOpacity="0.7" />
        </radialGradient>
        <radialGradient id={`${id}-shadow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#241668" stopOpacity="0.3" />
          <stop offset="1" stopColor="#241668" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="120" cy="182" rx="80" ry="10" fill={`url(#${id}-shadow)`} />
      <g transform="rotate(5 110 92)">
        <path d="M60 22 H146 L176 52 V150 Q176 164 162 164 H74 Q60 164 60 150 Z" fill={`url(#${id}-page)`} />
        <path d="M146 22 V42 Q146 52 156 52 H176 Z" fill="#C9B8FF" />
        <rect x="78" y="70" width="60" height="8" rx="4" fill="#E6DDFF" />
        <rect x="78" y="88" width="80" height="8" rx="4" fill="#EFE9FF" />
        <rect x="78" y="106" width="44" height="8" rx="4" fill="#EFE9FF" />
      </g>
      {/* The magnifying glass */}
      <line x1="168" y1="150" x2="196" y2="178" stroke={`url(#${id}-glass)`} strokeWidth="12" strokeLinecap="round" />
      <circle cx="150" cy="130" r="30" fill={`url(#${id}-lens)`} stroke={`url(#${id}-glass)`} strokeWidth="9" />
      <path d="M142 122 Q150 114 158 122" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" opacity="0.9" />
      <Sparkle x={196} y={24} size={20} fill="#7B57FA" />
      <Sparkle x={28} y={46} size={12} fill="#9C7DFF" opacity={0.85} />
      <Sparkle x={204} y={96} size={8} fill="#C9B8FF" />
      <Sparkle x={34} y={124} size={7} fill="#C9B8FF" />
    </svg>
  );
}
