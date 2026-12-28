"use client";

/**
 * An ad drawn on the screen from the same layout the ad renderer uses (convex/lib/creative/scene.ts), so a change to a
 * headline, a color or a shape shows at once, before anything is priced or made. A picture that doesn't exist yet is a
 * marked space, never a stand-in photo.
 */
import { useId, useMemo, useState } from "react";

import { ChevronLeft, ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";

import { brandOf, buildManifest } from "../../../../../convex/lib/creative/manifest";
import { pictureNodes, wordNodes, type Focus, type Node } from "../../../../../convex/lib/creative/scene";
import { DIMENSIONS, isVideoFormat, type Format, type ItemContent, type Ratio } from "../../../../../convex/lib/creative/spec";

export type PreviewAsset = { assetId: string; kind: string; url: string | null; label: string };
export type PreviewBrand = { name: string; color: string | null; logoAssetId: string | null };

const align = (focus: Focus) => `x${focus.x <= 0.25 ? "Min" : focus.x >= 0.75 ? "Max" : "Mid"}Y${focus.y <= 0.25 ? "Min" : focus.y >= 0.75 ? "Max" : "Mid"} slice`;

function Draw({ nodes, urls, shade }: { nodes: Node[]; urls: ReadonlyMap<string, PreviewAsset>; shade: string }) {
  return nodes.map((node, index) => {
    if (node.t === "rect") return <rect key={index} x={node.x} y={node.y} width={node.w} height={node.h} rx={node.r} fill={node.fill} />;
    if (node.t === "shade") return <rect key={index} x={node.x} y={node.y} width={node.w} height={node.h} fill={`url(#${shade})`} />;
    if (node.t === "text")
      return (
        <text key={index} x={node.x} y={node.y} fontSize={node.size} fontWeight={node.weight} fill={node.fill} textAnchor={node.anchor} style={{ fontFamily: "Inter, var(--font-sans), sans-serif", letterSpacing: 0 }}>
          {node.value}
        </text>
      );
    const asset = urls.get(node.assetId);
    if (!asset?.url) return <rect key={index} x={node.x} y={node.y} width={node.w} height={node.h} fill="#d9ccff" />;
    if (asset.kind === "video")
      return (
        <foreignObject key={index} x={node.x} y={node.y} width={node.w} height={node.h}>
          <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" />
        </foreignObject>
      );
    return <image key={index} href={asset.url} x={node.x} y={node.y} width={node.w} height={node.h} preserveAspectRatio={node.focus.x < 0 ? "xMidYMid meet" : align(node.focus)} />;
  });
}

export function AdPreview({ format, content, ratio, brand, assets, frame = 0, className }: { format: Format; content: ItemContent; ratio: Ratio; brand: PreviewBrand; assets: ReadonlyMap<string, PreviewAsset>; frame?: number; className?: string }) {
  const id = useId();
  const manifest = useMemo(() => buildManifest({ format, content, ratio, brand: brandOf(brand), kinds: new Map([...assets].map(([key, asset]) => [key, asset.kind as "image"])), audio: null, captions: [] }), [format, content, ratio, brand, assets]);
  const scene = manifest.scenes[Math.min(frame, manifest.scenes.length - 1)];
  const waiting = scene.sources.length < (scene.kind === "card" ? 0 : scene.kind === "pair" ? 2 : 1);
  const shot = format === "before_after" ? undefined : content.shots[Math.min(frame, content.shots.length - 1)];
  const { width, height } = manifest;
  const said = [content.headline, content.support, content.offer, content.cta].filter(Boolean).join(". ");
  const what = shot?.source.kind === "clip" ? "A new clip goes here" : shot?.source.kind === "image" ? "A new picture goes here" : "Your photo goes here";
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Preview, ${DIMENSIONS[ratio].label.toLowerCase()} shape. ${waiting ? `${what}. ` : ""}${said}`} className={cn("block h-auto w-full rounded-[1.1rem] bg-muted", className)}>
      <defs>
        <linearGradient id={`${id}-shade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#170a46" stopOpacity="0" />
          <stop offset="0.45" stopColor="#170a46" stopOpacity="0.6" />
          <stop offset="1" stopColor="#170a46" stopOpacity="0.9" />
        </linearGradient>
        <linearGradient id={`${id}-empty`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#efe8ff" />
          <stop offset="1" stopColor="#b79cff" />
        </linearGradient>
      </defs>
      {waiting ? (
        <>
          <rect width={width} height={height} fill={`url(#${id}-empty)`} />
          <text x={width / 2} y={height * 0.26} textAnchor="middle" fontSize={width * 0.045} fontWeight={600} fill="#2a1a55" style={{ fontFamily: "Inter, var(--font-sans), sans-serif" }}>
            {what}
          </text>
        </>
      ) : (
        <Draw nodes={pictureNodes(manifest, scene)} urls={assets} shade={`${id}-shade`} />
      )}
      <Draw nodes={wordNodes(manifest, scene)} urls={assets} shade={`${id}-shade`} />
    </svg>
  );
}

/** The preview with its shapes and, for anything with more than one part, a way through them. */
export function PreviewStage(props: { format: Format; content: ItemContent; brand: PreviewBrand; assets: ReadonlyMap<string, PreviewAsset> }) {
  const { format, content } = props;
  const [shape, setShape] = useState<Ratio>(content.ratios[0]);
  const [frame, setFrame] = useState(0);
  const ratio = content.ratios.includes(shape) ? shape : content.ratios[0];
  const parts = format === "before_after" ? 1 : content.shots.length;
  const at = Math.min(frame, parts - 1);
  const seconds = isVideoFormat(format) ? content.shots[at]?.seconds : null;
  const step = "grid size-11 place-items-center rounded-xl bg-white/85 text-[#2a1a55] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-45 dark:bg-white/15 dark:text-white dark:hover:bg-white/25 sm:size-9";
  return (
    <div className="grid gap-3 rounded-[1.5rem] bg-[linear-gradient(160deg,#efe8ff,#c9b5ff)] p-4 dark:bg-[linear-gradient(160deg,#392a6b,#231a45)]">
      <div className={cn("mx-auto w-full", ratio === "9:16" ? "max-w-[12.5rem]" : ratio === "4:5" ? "max-w-[16rem]" : "max-w-[18rem]")}>
        <AdPreview {...props} ratio={ratio} frame={at} className="shadow-[0_24px_40px_-24px_rgb(43_20_120/.7)]" />
      </div>
      {parts > 1 ? (
        <div className="flex items-center justify-center gap-3 text-sm font-medium text-[#2a1a55] dark:text-white">
          <button type="button" className={step} disabled={at === 0} onClick={() => setFrame(at - 1)} aria-label="Previous part">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span aria-live="polite" className="tabular-nums">
            {format === "carousel" ? "Card" : "Shot"} {at + 1} of {parts}
            {seconds ? ` · ${seconds}s` : ""}
          </span>
          <button type="button" className={step} disabled={at === parts - 1} onClick={() => setFrame(at + 1)} aria-label="Next part">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      {content.ratios.length > 1 ? (
        <div role="group" aria-label="Shape shown" className="flex justify-center gap-1.5">
          {content.ratios.map((option) => (
            <button key={option} type="button" aria-pressed={option === ratio} onClick={() => setShape(option)} className={cn("inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:min-h-8", option === ratio ? "bg-[#2a1a55] text-white dark:bg-white dark:text-[#2a1a55]" : "text-[#2a1a55] hover:bg-white/50 dark:text-white dark:hover:bg-white/10")}>
              {DIMENSIONS[option].label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
