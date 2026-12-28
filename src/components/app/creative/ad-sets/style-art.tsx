/**
 * One picture for each kind of ad (docs/marketing/11-ad-creative-sets.md), in the look of Selestial's own spots
 * (components/brand/illustrations.tsx): white and lavender forms, a violet accent, a soft shadow and four-point stars.
 * They say what a kind of ad is, never what an owner's will look like: no sample company, no words, nobody's face.
 * Decorative, so every one is aria-hidden and the name beside it does the telling.
 */
import { useId, type ReactNode } from "react";

import { Sparkle, SpotDefs } from "@/components/brand/illustrations";
import { cn } from "@/lib/utils";

import type { Style } from "../../../../../convex/lib/marketing/creative/catalog";

type Draw = (id: string) => ReactNode;

/** Drawn 240 × 180 with everything that matters in the middle square, so a small square keeps the whole idea. */
const PLAY = (id: string, x: number, y: number, r = 17) => (
  <>
    <circle cx={x} cy={y} r={r + 4} fill="#FFFFFF" />
    <circle cx={x} cy={y} r={r} fill={`url(#${id}-violet)`} />
    <circle cx={x} cy={y} r={r} fill={`url(#${id}-shine)`} />
    <path d={`M${x - r * 0.27} ${y - r * 0.42} L${x + r * 0.47} ${y} L${x - r * 0.27} ${y + r * 0.42} Z`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="2.5" strokeLinejoin="round" />
  </>
);

const ART: Record<Style, Draw> = {
  // One finished picture: a view, a line to read and a button, with a spare sheet behind it.
  static: (id) => (
    <>
      <rect x="82" y="30" width="86" height="116" rx="14" fill={`url(#${id}-lav)`} transform="rotate(11 125 88)" />
      <g transform="rotate(-5 118 90)">
        <rect x="72" y="28" width="92" height="124" rx="15" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
        <rect x="81" y="37" width="74" height="62" rx="9" fill="#E6DDFF" />
        <circle cx="138" cy="54" r="8" fill="#FCE9A8" />
        <path d="M81 90 V84 L101 63 L118 80 L130 70 L155 91 Q155 99 146 99 H90 Q81 99 81 90 Z" fill={`url(#${id}-violet)`} />
        <rect x="81" y="108" width="62" height="7" rx="3.5" fill="#B49BFF" />
        <rect x="81" y="120" width="42" height="5" rx="2.5" fill="#D9CEFF" />
        <rect x="81" y="132" width="38" height="12" rx="6" fill={`url(#${id}-violet)`} />
      </g>
      <Sparkle x={172} y={18} size={20} fill="#7B57FA" />
      <Sparkle x={44} y={48} size={11} fill="#9C7DFF" opacity={0.85} />
    </>
  ),
  // Someone filming themselves: a phone inside a ring light, and what they say.
  ugc_video: (id) => (
    <>
      <path d="M120 142 V160 M120 150 L98 164 M120 150 L142 164" stroke="#B49BFF" strokeWidth="6" strokeLinecap="round" />
      <circle cx="120" cy="84" r="61" fill="none" stroke={`url(#${id}-lav)`} strokeWidth="13" />
      <circle cx="120" cy="84" r="61" fill="none" stroke="#FFFFFF" strokeOpacity="0.75" strokeWidth="5" />
      <rect x="88" y="29" width="64" height="112" rx="14" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
      <rect x="94" y="36" width="52" height="98" rx="9" fill="#E6DDFF" />
      <circle cx="120" cy="74" r="13" fill={`url(#${id}-violet)`} />
      <circle cx="120" cy="74" r="13" fill={`url(#${id}-shine)`} />
      <path d="M96 118 Q98 92 120 92 Q142 92 144 118 V125 Q144 134 136 134 H104 Q96 134 96 125 Z" fill={`url(#${id}-violet)`} />
      <rect x="101" y="112" width="38" height="13" rx="6.5" fill="#FFFFFF" />
      <path d="M108 118.5 H131" stroke="#9C7DFF" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M154 30 Q154 21 163 21 H192 Q201 21 201 30 V45 Q201 54 192 54 H172 L160 63 V54 Q154 53 154 45 Z" fill="#FFFFFF" stroke="#C9B8FF" strokeWidth="2" />
      <path d="M166 34 V41 M174 30 V45 M182 33 V42 M190 36 V39" stroke="#7B57FA" strokeWidth="4" strokeLinecap="round" />
      <Sparkle x={36} y={24} size={15} fill="#7B57FA" />
    </>
  ),
  // A checklist in motion: the same card arriving, with where it was still showing behind it.
  animation: (id) => (
    <>
      <rect x="40" y="48" width="104" height="86" rx="14" fill="#C9B8FF" opacity="0.35" transform="rotate(-8 92 91)" />
      <rect x="54" y="41" width="112" height="94" rx="15" fill={`url(#${id}-lav)`} opacity="0.7" transform="rotate(-4 110 88)" />
      <rect x="70" y="32" width="120" height="104" rx="16" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
      {[56, 84, 112].map((y, i) => (
        <g key={y}>
          <circle cx="92" cy={y} r="9.5" fill={i < 2 ? `url(#${id}-violet)` : "#FFFFFF"} stroke={i < 2 ? "none" : "#B49BFF"} strokeWidth="2.5" />
          {i < 2 ? <path d={`M87.5 ${y + 0.3} L91 ${y + 3.8} L97 ${y - 3}`} fill="none" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /> : null}
          <rect x="110" y={y - 4} width={[60, 46, 34][i]} height="8" rx="4" fill={i < 2 ? "#C9B8FF" : "#E6DDFF"} />
        </g>
      ))}
      {PLAY(id, 182, 130)}
      <path d="M24 74 H42 M18 92 H34 M26 110 H40" stroke="#9C7DFF" strokeWidth="4" strokeLinecap="round" />
      <Sparkle x={180} y={12} size={17} fill="#7B57FA" />
    </>
  ),
  // One window, half still to do, with the handle that slides between them.
  before_after: (id) => (
    <>
      <rect x="48" y="26" width="144" height="118" rx="17" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
      <path d="M57 48 Q57 35 70 35 H120 V135 H70 Q57 135 57 122 Z" fill="#AFA6C9" />
      <path d="M120 35 H170 Q183 35 183 48 V122 Q183 135 170 135 H120 Z" fill="#E6DDFF" />
      <path d="M57 108 Q88 90 120 104 V135 H70 Q57 135 57 122 Z" fill="#8F86AB" />
      <path d="M120 104 Q152 90 183 108 V122 Q183 135 170 135 H120 Z" fill={`url(#${id}-violet)`} />
      <circle cx="166" cy="54" r="9" fill="#FCE9A8" />
      <ellipse cx="82" cy="62" rx="14" ry="8" fill="#8F86AB" opacity="0.7" transform="rotate(-14 82 62)" />
      <ellipse cx="103" cy="84" rx="8" ry="5" fill="#8F86AB" opacity="0.7" />
      <circle cx="71" cy="86" r="4" fill="#8F86AB" opacity="0.7" />
      <path d="M131 66 L146 44 M133 84 L142 71" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" opacity="0.8" />
      <path d="M120 26 V144" stroke="#FFFFFF" strokeWidth="5" />
      <circle cx="120" cy="85" r="17" fill="#FFFFFF" />
      <circle cx="120" cy="85" r="13.5" fill={`url(#${id}-violet)`} />
      <path d="M116 79.5 L110.5 85 L116 90.5 M124 79.5 L129.5 85 L124 90.5" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <Sparkle x={178} y={12} size={22} fill="#7B57FA" />
      <Sparkle x={196} y={94} size={11} fill="#9C7DFF" opacity={0.85} />
    </>
  ),
  // The work itself: a spray bottle, and the bright path it leaves across a surface.
  process_reel: (id) => (
    <>
      <rect x="42" y="30" width="156" height="110" rx="18" fill={`url(#${id}-lav)`} />
      <path d="M42 122 Q92 118 122 88 T198 46 V88 Q160 96 138 118 T84 140 H60 Q42 140 42 122 Z" fill="#FFFFFF" opacity="0.92" />
      <path d="M78 130 Q112 124 134 100 T186 66" fill="none" stroke="#E6DDFF" strokeWidth="5" strokeLinecap="round" />
      <g transform="rotate(-9 92 92)">
        <path d="M74 76 Q74 66 84 66 H102 Q112 66 114 76 L120 128 Q121 142 108 142 H80 Q67 142 68 128 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
        <rect x="75" y="92" width="38" height="28" rx="7" fill={`url(#${id}-violet)`} />
        <Sparkle x={86} y={98} size={16} fill="#FFFFFF" />
        <rect x="85" y="52" width="17" height="16" rx="4" fill="#B49BFF" />
        <path d="M76 36 H112 Q120 36 120 43 V48 Q120 53 114 53 H86 Q76 53 76 44 Z" fill={`url(#${id}-violet)`} />
        <path d="M108 53 Q109 62 117 65" fill="none" stroke="#4B2BC9" strokeWidth="5" strokeLinecap="round" />
      </g>
      <g fill="#FFFFFF">
        <circle cx="130" cy="44" r="3.4" />
        <circle cx="142" cy="39" r="2.6" />
        <circle cx="143" cy="51" r="3" />
        <circle cx="155" cy="45" r="2.4" />
      </g>
      {PLAY(id, 182, 132)}
      <Sparkle x={166} y={44} size={18} fill="#7B57FA" />
      <Sparkle x={22} y={26} size={12} fill="#9C7DFF" opacity={0.85} />
    </>
  ),
  // A customer's words: one large quote, a few lines and a heart.
  review_card: (id) => (
    <>
      <rect x="88" y="24" width="112" height="82" rx="18" fill={`url(#${id}-lav)`} transform="rotate(6 144 65)" />
      <path d="M44 50 Q44 34 60 34 H164 Q180 34 180 50 V110 Q180 126 164 126 H96 L72 148 V126 H60 Q44 126 44 110 Z" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" strokeLinejoin="round" />
      <path d="M62 70 Q62 51 80 48 V56 Q72 58 72 65 H80 V80 H62 Z M86 70 Q86 51 104 48 V56 Q96 58 96 65 H104 V80 H86 Z" fill={`url(#${id}-violet)`} />
      <rect x="114" y="58" width="50" height="8" rx="4" fill="#D9CEFF" />
      <rect x="114" y="72" width="36" height="8" rx="4" fill="#E6DDFF" />
      <rect x="62" y="92" width="100" height="8" rx="4" fill="#D9CEFF" />
      <rect x="62" y="106" width="66" height="8" rx="4" fill="#E6DDFF" />
      <circle cx="176" cy="124" r="23" fill="#FFFFFF" />
      <circle cx="176" cy="124" r="19" fill={`url(#${id}-violet)`} />
      <circle cx="176" cy="124" r="19" fill={`url(#${id}-shine)`} />
      <path d="M176 133.5 C162 124 166 113.5 172 115 Q175 116 176 119 Q177 116 180 115 C186 113.5 190 124 176 133.5 Z" fill="#FFFFFF" />
      <Sparkle x={26} y={22} size={16} fill="#7B57FA" />
    </>
  ),
  // Cards to swipe, the middle one in front, with the dots that say how many.
  service_carousel: (id) => (
    <>
      <rect x="30" y="44" width="66" height="84" rx="13" fill={`url(#${id}-lav)`} stroke="#FFFFFF" strokeOpacity="0.8" strokeWidth="2" transform="rotate(-9 63 128)" />
      <rect x="144" y="44" width="66" height="84" rx="13" fill={`url(#${id}-lav)`} stroke="#FFFFFF" strokeOpacity="0.8" strokeWidth="2" transform="rotate(9 177 128)" />
      <rect x="74" y="26" width="92" height="114" rx="16" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
      <rect x="83" y="35" width="74" height="62" rx="10" fill="#E6DDFF" />
      <path d="M93 70 H147 V74 Q147 90 131 90 H109 Q93 90 93 74 Z" fill={`url(#${id}-violet)`} />
      <path d="M99 70 V53 Q99 46 106 46 Q112 46 112 52" fill="none" stroke="#7B57FA" strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="124" cy="62" r="6" fill="#FFFFFF" />
      <circle cx="134" cy="56" r="4.5" fill="#FFFFFF" />
      <circle cx="135" cy="66" r="3.5" fill="#FFFFFF" />
      <rect x="83" y="106" width="56" height="8" rx="4" fill="#B49BFF" />
      <rect x="83" y="120" width="38" height="7" rx="3.5" fill="#D9CEFF" />
      <circle cx="168" cy="86" r="18" fill="#FFFFFF" />
      <circle cx="168" cy="86" r="14.5" fill={`url(#${id}-violet)`} />
      <path d="M161.5 86 H174 M169 80.5 L174.5 86 L169 91.5" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="99" y="150" width="20" height="7" rx="3.5" fill="#7B57FA" />
      <circle cx="129" cy="153.5" r="3.5" fill="#B49BFF" />
      <circle cx="141" cy="153.5" r="3.5" fill="#B49BFF" />
      <Sparkle x={176} y={16} size={17} fill="#7B57FA" />
      <Sparkle x={44} y={24} size={11} fill="#9C7DFF" opacity={0.85} />
    </>
  ),
  // Who comes to the door: a name badge on its cord, and a broom beside it.
  meet_team: (id) => (
    <>
      <g transform="rotate(14 178 90)">
        <rect x="174" y="18" width="8" height="92" rx="4" fill="#B49BFF" />
        <rect x="164" y="104" width="28" height="13" rx="5" fill={`url(#${id}-violet)`} />
        <path d="M163 116 H193 L200 148 Q178 156 156 148 Z" fill="#FCE9A8" />
        <path d="M170 120 L167 147 M178 120 V150 M186 120 L189 147" stroke="#E3C46A" strokeWidth="2.5" strokeLinecap="round" />
      </g>
      <path d="M84 8 L108 42 L132 8" fill="none" stroke={`url(#${id}-violet)`} strokeWidth="8" strokeLinejoin="round" />
      <rect x="58" y="42" width="100" height="106" rx="17" fill={`url(#${id}-white)`} stroke="#C9B8FF" strokeWidth="2" />
      <rect x="94" y="36" width="28" height="13" rx="6.5" fill={`url(#${id}-violet)`} />
      <circle cx="108" cy="78" r="15" fill={`url(#${id}-lav)`} />
      <path d="M92 74 Q92 59 108 59 Q124 59 124 74 H131 Q133 78 128 78 H94 Q92 78 92 74 Z" fill={`url(#${id}-violet)`} />
      <path d="M80 116 Q82 96 108 96 Q134 96 136 116 Z" fill={`url(#${id}-violet)`} />
      <rect x="80" y="123" width="56" height="7" rx="3.5" fill="#B49BFF" />
      <rect x="90" y="135" width="36" height="5" rx="2.5" fill="#D9CEFF" />
      <Sparkle x={36} y={26} size={18} fill="#7B57FA" />
      <Sparkle x={36} y={112} size={10} fill="#9C7DFF" opacity={0.85} />
    </>
  ),
};

/** `small` is a square for lists and mixes; otherwise the picture on a style's own card. */
export function StyleArt({ style, small, className }: { style: Style; small?: boolean; className?: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  return (
    <span aria-hidden className={cn("block overflow-hidden bg-linear-to-br from-[#f6f2ff] to-[#dfd4ff] dark:from-[#2c2154] dark:to-[#1a1335]", small ? "aspect-square" : "aspect-[4/3]", className)}>
      <svg viewBox={small ? "24 0 192 176" : "0 -4 240 180"} preserveAspectRatio="xMidYMid meet" className="block size-full">
        <SpotDefs id={id} />
        <ellipse cx="120" cy="164" rx="74" ry="8" fill={`url(#${id}-shadow)`} />
        {ART[style](id)}
      </svg>
    </span>
  );
}
