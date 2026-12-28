/**
 * Selestial's own spot illustrations, drawn for the app in the look of the lavender ad renders: soft white and
 * lavender forms, a violet accent, a gentle shadow and a few four-point stars. Pure SVG, so they stay sharp, follow
 * no network, and read the same in both themes. Decorative only: every one is aria-hidden, and the words beside it
 * say what it means.
 */
import { useId } from "react";

import { cn } from "@/lib/utils";

const STAR = "M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z";

export function Sparkle({ x, y, size, fill, opacity = 1 }: { x: number; y: number; size: number; fill: string; opacity?: number }) {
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

/*
 * The spot family: one 120 × 120 picture per kind of empty or first-run screen, sharing the all-clear icon's light,
 * palette, ground shadow and stars. `SPOT_ART` names them so a screen can ask for one by its meaning.
 */

/** The shared gradients and the ground shadow every spot uses, under ids unique to this instance. */
export function SpotDefs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-white`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="1" stopColor="#E6DDFF" />
      </linearGradient>
      <linearGradient id={`${id}-lav`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#D9CEFF" />
        <stop offset="1" stopColor="#A88CFF" />
      </linearGradient>
      <linearGradient id={`${id}-violet`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#B49BFF" />
        <stop offset="0.55" stopColor="#7B57FA" />
        <stop offset="1" stopColor="#4B2BC9" />
      </linearGradient>
      <radialGradient id={`${id}-shine`} cx="0.35" cy="0.25" r="0.6">
        <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.6" />
        <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-shadow`} cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#3A26B0" stopOpacity="0.28" />
        <stop offset="1" stopColor="#3A26B0" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

function Spot({ className, children }: { className?: string; children: (id: string) => React.ReactNode }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 120 120" aria-hidden className={cn("size-24", className)}>
      <SpotDefs id={id} />
      <ellipse cx="60" cy="106" rx="40" ry="7" fill={`url(#${id}-shadow)`} />
      {children(id)}
    </svg>
  );
}

/** Knowledge and sources: an open book, its pages lifting, a star on the spine. */
export function KnowledgeArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <path d="M60 46 Q42 36 18 40 V92 Q42 88 60 98 Z" fill={`url(#${id}-white)`} />
          <path d="M60 46 Q78 36 102 40 V92 Q78 88 60 98 Z" fill={`url(#${id}-white)`} />
          <path d="M60 46 Q42 36 18 40 V92 Q42 88 60 98" fill="none" stroke="#C9B8FF" strokeWidth="2" />
          <path d="M60 46 Q78 36 102 40 V92 Q78 88 60 98" fill="none" stroke="#C9B8FF" strokeWidth="2" />
          <path d="M60 46 V98" stroke={`url(#${id}-violet)`} strokeWidth="4" strokeLinecap="round" />
          <path d="M28 54 Q40 52 50 56 M28 64 Q40 62 50 66 M28 74 Q38 72 46 75" stroke="#D9CEFF" strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M70 56 Q80 52 92 54 M70 66 Q80 62 92 64" stroke="#D9CEFF" strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M62 44 Q76 24 96 26 Q80 32 66 46 Z" fill={`url(#${id}-lav)`} opacity="0.9" />
          <Sparkle x={52} y={18} size={16} fill="#7B57FA" />
          <Sparkle x={98} y={60} size={8} fill="#C9B8FF" />
          <Sparkle x={10} y={30} size={7} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Services, prices and invoices: a price tag resting on a receipt. */
export function PricingArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <g transform="rotate(-6 56 60)">
            <path d="M30 22 H80 V96 L73 91 L66 96 L59 91 L52 96 L45 91 L38 96 L30 91 Z" fill={`url(#${id}-white)`} />
            <rect x="40" y="36" width="30" height="5" rx="2.5" fill="#D9CEFF" />
            <rect x="40" y="48" width="22" height="5" rx="2.5" fill="#E6DDFF" />
            <rect x="40" y="60" width="26" height="5" rx="2.5" fill="#E6DDFF" />
            <rect x="40" y="74" width="30" height="6" rx="3" fill="#C9B8FF" />
          </g>
          <g transform="rotate(18 86 70)">
            <path d="M66 52 H98 Q104 52 104 58 V82 Q104 88 98 88 H66 L54 70 Z" fill={`url(#${id}-violet)`} />
            <path d="M66 52 H98 Q104 52 104 58 V82 Q104 88 98 88 H66 L54 70 Z" fill={`url(#${id}-shine)`} />
            <circle cx="67" cy="70" r="4.5" fill="#FFFFFF" />
            <text x="84" y="77" textAnchor="middle" fontSize="19" fontWeight="700" fontFamily="system-ui, sans-serif" fill="#FFFFFF">$</text>
          </g>
          <Sparkle x={92} y={16} size={14} fill="#7B57FA" />
          <Sparkle x={14} y={44} size={8} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Standards and checklists: a clipboard with ticked lines and a ribbon. */
export function StandardArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <rect x="28" y="20" width="60" height="80" rx="10" fill={`url(#${id}-lav)`} />
          <rect x="33" y="28" width="50" height="68" rx="6" fill={`url(#${id}-white)`} />
          <rect x="44" y="14" width="28" height="14" rx="5" fill={`url(#${id}-violet)`} />
          {[42, 58, 74].map((y, i) => (
            <g key={y}>
              <rect x="40" y={y} width="9" height="9" rx="2.5" fill={i < 2 ? "#7B57FA" : "#E6DDFF"} />
              {i < 2 ? <path d={`M42 ${y + 4.5} l2 2 l3.5 -4`} stroke="#FFFFFF" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
              <rect x="53" y={y + 2} width={i === 1 ? 18 : 24} height="5" rx="2.5" fill="#D9CEFF" />
            </g>
          ))}
          <circle cx="88" cy="84" r="13" fill={`url(#${id}-violet)`} />
          <circle cx="88" cy="84" r="13" fill={`url(#${id}-shine)`} />
          <path d="M82 95 L80 108 L88 103 L96 108 L94 95" fill="#4B2BC9" />
          <Sparkle x={84} y={78} size={8} fill="#FFFFFF" />
          <Sparkle x={96} y={18} size={13} fill="#7B57FA" />
          <Sparkle x={12} y={50} size={7} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** Integrations: two puzzle pieces about to meet, a spark between them. */
export function ConnectArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <g transform="rotate(-8 38 62)">
            <path d="M16 40 H48 V52 Q58 50 58 60 Q58 70 48 68 V84 H16 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          </g>
          <g transform="rotate(8 82 62)">
            <path d="M74 40 H104 V84 H74 V70 Q66 72 66 62 Q66 52 74 54 Z" fill={`url(#${id}-violet)`} />
            <path d="M74 40 H104 V84 H74 V70 Q66 72 66 62 Q66 52 74 54 Z" fill={`url(#${id}-shine)`} />
          </g>
          <path d="M60 46 l0 -7 M66 49 l5 -5 M54 49 l-5 -5" stroke="#9C7DFF" strokeWidth="2.5" strokeLinecap="round" />
          <Sparkle x={86} y={14} size={14} fill="#7B57FA" />
          <Sparkle x={14} y={22} size={8} fill="#9C7DFF" opacity={0.85} />
          <Sparkle x={52} y={84} size={9} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** Messages and conversations: a speech bubble and a paper plane leaving it. */
export function MessagesArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <path d="M18 34 Q18 24 28 24 H74 Q84 24 84 34 V64 Q84 74 74 74 H42 L28 88 V74 Q18 74 18 64 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <rect x="30" y="38" width="40" height="6" rx="3" fill="#D9CEFF" />
          <rect x="30" y="52" width="28" height="6" rx="3" fill="#E6DDFF" />
          <g transform="rotate(-18 86 70)">
            <path d="M64 70 L106 52 L92 92 L82 78 Z" fill={`url(#${id}-violet)`} />
            <path d="M82 78 L106 52 L86 84 Z" fill="#4B2BC9" />
          </g>
          <path d="M50 96 Q60 90 66 84" stroke="#C9B8FF" strokeWidth="2.5" strokeDasharray="3 5" strokeLinecap="round" fill="none" />
          <Sparkle x={94} y={18} size={13} fill="#7B57FA" />
          <Sparkle x={8} y={46} size={7} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Reports and measures: a small bar chart, one bar still growing. */
export function ChartArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <rect x="16" y="26" width="88" height="72" rx="12" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <rect x="30" y="66" width="12" height="22" rx="4" fill="#D9CEFF" />
          <rect x="48" y="54" width="12" height="34" rx="4" fill={`url(#${id}-lav)`} />
          <rect x="66" y="44" width="12" height="44" rx="4" fill={`url(#${id}-violet)`} />
          <rect x="84" y="70" width="12" height="18" rx="4" fill="#E6DDFF" strokeDasharray="3 3" stroke="#B49BFF" strokeWidth="1.5" />
          <path d="M90 64 V54 M86 58 L90 54 L94 58" stroke="#7B57FA" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M30 40 H60" stroke="#E6DDFF" strokeWidth="5" strokeLinecap="round" />
          <Sparkle x={92} y={10} size={14} fill="#7B57FA" />
          <Sparkle x={6} y={40} size={7} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Schedules and visits: a calendar page with a clock in front of it. */
export function CalendarArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <rect x="18" y="24" width="72" height="70" rx="12" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <path d="M18 36 Q18 24 30 24 H78 Q90 24 90 36 V42 H18 Z" fill={`url(#${id}-violet)`} />
          <rect x="32" y="16" width="6" height="14" rx="3" fill="#4B2BC9" />
          <rect x="70" y="16" width="6" height="14" rx="3" fill="#4B2BC9" />
          {[0, 1, 2].map((row) => [0, 1, 2, 3].map((col) => <rect key={`${row}-${col}`} x={28 + col * 14} y={50 + row * 12} width="8" height="7" rx="2" fill={row === 1 && col === 2 ? "#7B57FA" : "#E6DDFF"} />))}
          <circle cx="88" cy="82" r="17" fill={`url(#${id}-lav)`} />
          <circle cx="88" cy="82" r="13" fill="#FFFFFF" />
          <path d="M88 74 V82 L94 86" stroke="#4B2BC9" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <Sparkle x={96} y={12} size={13} fill="#7B57FA" />
          <Sparkle x={6} y={56} size={7} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Hiring and applicants: a name badge on its clip, with a plus for the next person. */
export function ApplicantArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <rect x="52" y="10" width="16" height="22" rx="4" fill="#C9B8FF" />
          <rect x="26" y="26" width="68" height="74" rx="12" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <rect x="50" y="22" width="20" height="10" rx="5" fill={`url(#${id}-violet)`} />
          <circle cx="60" cy="54" r="12" fill={`url(#${id}-lav)`} />
          <path d="M42 84 Q44 70 60 70 Q76 70 78 84" fill={`url(#${id}-lav)`} />
          <circle cx="90" cy="88" r="13" fill={`url(#${id}-violet)`} />
          <circle cx="90" cy="88" r="13" fill={`url(#${id}-shine)`} />
          <path d="M90 81 V95 M83 88 H97" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
          <Sparkle x={94} y={16} size={13} fill="#7B57FA" />
          <Sparkle x={8} y={48} size={7} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Setup finished, first work started: a rocket lifting off a soft cloud. */
export function LaunchArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <path d="M24 96 Q20 84 32 82 Q34 72 46 74 Q52 66 62 72 Q74 68 78 78 Q92 76 94 88 Q100 96 92 98 H30 Q24 98 24 96 Z" fill={`url(#${id}-white)`} />
          <g transform="rotate(30 64 50)">
            <path d="M64 14 Q78 28 78 52 V70 H50 V52 Q50 28 64 14 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
            <circle cx="64" cy="42" r="7" fill={`url(#${id}-violet)`} />
            <circle cx="64" cy="42" r="7" fill={`url(#${id}-shine)`} />
            <path d="M50 56 L40 72 H50 Z M78 56 L88 72 H78 Z" fill={`url(#${id}-violet)`} />
            <path d="M56 70 Q64 92 72 70 Z" fill="#B49BFF" />
            <path d="M60 70 Q64 84 68 70 Z" fill="#FFFFFF" />
          </g>
          <Sparkle x={18} y={18} size={13} fill="#7B57FA" />
          <Sparkle x={96} y={30} size={9} fill="#9C7DFF" opacity={0.85} />
          <Sparkle x={30} y={52} size={7} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** A plan upgrade: a gift box with its lid lifting and stars coming out. */
export function GiftArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <rect x="26" y="56" width="68" height="44" rx="8" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <rect x="54" y="56" width="12" height="44" fill={`url(#${id}-violet)`} />
          <g transform="rotate(-12 60 46)">
            <rect x="20" y="40" width="80" height="16" rx="6" fill={`url(#${id}-lav)`} />
            <rect x="54" y="40" width="12" height="16" fill="#4B2BC9" />
            <path d="M60 40 Q46 22 40 32 Q38 40 60 40 Q82 40 80 32 Q74 22 60 40 Z" fill={`url(#${id}-violet)`} />
          </g>
          <Sparkle x={52} y={8} size={14} fill="#7B57FA" />
          <Sparkle x={80} y={14} size={9} fill="#9C7DFF" />
          <Sparkle x={30} y={16} size={8} fill="#C9B8FF" />
          <Sparkle x={98} y={60} size={7} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** Customers and properties: a small house with a lit window and a sparkle on the roof. */
export function HomeArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <path d="M26 58 L60 30 L94 58 V94 Q94 100 88 100 H32 Q26 100 26 94 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <path d="M18 62 L60 26 L102 62" fill="none" stroke={`url(#${id}-violet)`} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="74" y="30" width="10" height="18" rx="2" fill={`url(#${id}-lav)`} />
          <rect x="52" y="70" width="16" height="30" rx="3" fill={`url(#${id}-violet)`} />
          <circle cx="64" cy="86" r="1.8" fill="#FFFFFF" />
          <rect x="34" y="66" width="13" height="13" rx="3" fill="#FCE9A8" />
          <rect x="74" y="66" width="13" height="13" rx="3" fill="#E6DDFF" />
          <Sparkle x={50} y={6} size={14} fill="#7B57FA" />
          <Sparkle x={98} y={36} size={8} fill="#9C7DFF" opacity={0.85} />
          <Sparkle x={8} y={44} size={7} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** Deals and prospects: a target with an arrow in the centre. */
export function TargetArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <circle cx="56" cy="62" r="38" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
          <circle cx="56" cy="62" r="27" fill={`url(#${id}-lav)`} />
          <circle cx="56" cy="62" r="16" fill="#FFFFFF" />
          <circle cx="56" cy="62" r="7" fill={`url(#${id}-violet)`} />
          <path d="M58 60 L96 24" stroke="#4B2BC9" strokeWidth="4" strokeLinecap="round" />
          <path d="M90 18 L104 16 L102 30 L96 24 Z" fill={`url(#${id}-violet)`} />
          <path d="M96 24 L88 20 M96 24 L100 32" stroke="#B49BFF" strokeWidth="3" strokeLinecap="round" />
          <Sparkle x={14} y={14} size={13} fill="#7B57FA" />
          <Sparkle x={100} y={64} size={8} fill="#9C7DFF" opacity={0.85} />
        </>
      )}
    </Spot>
  );
}

/** Campaigns and posts: a megaphone with sound waves. */
export function MegaphoneArt({ className }: { className?: string }) {
  return (
    <Spot className={className}>
      {(id) => (
        <>
          <g transform="rotate(-14 56 62)">
            <path d="M24 52 H38 L78 30 V94 L38 72 H24 Q18 72 18 66 V58 Q18 52 24 52 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
            <path d="M78 30 Q88 62 78 94" fill={`url(#${id}-violet)`} />
            <path d="M78 30 Q88 62 78 94" fill={`url(#${id}-shine)`} />
            <path d="M30 72 L36 92 Q37 96 42 96 H46 Q50 96 49 92 L44 74" fill={`url(#${id}-lav)`} />
          </g>
          <path d="M92 40 Q100 46 100 56 M98 30 Q112 42 110 60" stroke="#9C7DFF" strokeWidth="3" strokeLinecap="round" fill="none" />
          <Sparkle x={96} y={10} size={13} fill="#7B57FA" />
          <Sparkle x={8} y={26} size={8} fill="#9C7DFF" opacity={0.85} />
          <Sparkle x={100} y={74} size={7} fill="#C9B8FF" />
        </>
      )}
    </Spot>
  );
}

/** Every spot by the meaning a screen asks for. */
export const SPOT_ART = {
  allClear: AllClearIcon,
  knowledge: KnowledgeArt,
  pricing: PricingArt,
  standard: StandardArt,
  connect: ConnectArt,
  messages: MessagesArt,
  chart: ChartArt,
  calendar: CalendarArt,
  applicant: ApplicantArt,
  launch: LaunchArt,
  gift: GiftArt,
  home: HomeArt,
  target: TargetArt,
  megaphone: MegaphoneArt,
} as const;
export type SpotArt = keyof typeof SPOT_ART;
