"use client";

import { InputNotice } from "@/lib/app/request-error";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, messageOf, TextInput } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { CalendarIcon, CheckCircle2, Download, FileImage, FolderClosed, Hand, Lock, Palette, RotateCcw, ShieldCheck, Sparkles, Upload, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { LaunchDrafts } from "./launch-drafts";
import { Spinner } from "@/components/ui/spinner";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";

import { PublishingView } from "../marketing/publishing";
import { ContentPlanView, monthNow } from "./content-plan";
import { SetsView, StartSetDoor } from "./sets/sets";

type Asset = { provenance: "real" | "generated" | "mixed" | "own"; permitted: boolean; ad: { setId: string; itemId: string; version: number; ratio: string } | null; appearance: { at: number } | null; assetId: string; kind: "image" | "video" | "logo"; origin: "original" | "composed" | "generated"; realWork: boolean; label: string; contentType: string; url: string | null; marketingPermission: { at: number; note: string } | null; generation: { prompt: string; jobId: string } | null; sources: string[]; selectedFor: string[]; adApproval: { state: "approved" | "not_for_ads"; at: number; note: string | null } | null; archivedAt: number | null; createdAt: number };

/** Each view has its own address (?view=), so a link from Marketing opens the right one. Three doors, and what is inside each. */
const GROUPS = [
  { id: "pictures", label: "Pictures", icon: FileImage, tabs: [{ id: "assets", label: "Pictures" }] },
  { id: "posts", label: "Posts", icon: CalendarIcon, tabs: [{ id: "plan", label: "Your posts" }, { id: "publishing", label: "Where they go" }] },
  { id: "make", label: "Make one", icon: Palette, tabs: [{ id: "compose", label: "From your photos" }, { id: "generate", label: "With AI" }, { id: "set", label: "Create a set" }, { id: "jobs", label: "Being made" }] },
] as const;
type Tab = (typeof GROUPS)[number]["tabs"][number]["id"];
const isTab = (value: string | null): value is Tab => GROUPS.some((group) => group.tabs.some((tab) => tab.id === value));

/** How an asset came to be, in words, on every card. Real work and generated work never look alike. */
function Provenance({ asset }: { asset: Asset }) {
  if (asset.origin === "generated") return <span className="rounded-full border border-brand-500/40 bg-brand-500/10 px-2 py-0.5 text-2xs font-semibold text-brand-300">AI generated</span>;
  // An ad with AI pictures in it says so, whatever else it holds.
  if (asset.origin === "composed" && (asset.provenance === "generated" || asset.provenance === "mixed")) return <span className="rounded-full border border-brand-500/40 bg-brand-500/10 px-2 py-0.5 text-2xs font-semibold text-brand-300">{asset.provenance === "mixed" ? "Real photos and AI pictures" : "Composed from AI pictures"}</span>;
  if (asset.origin === "composed") return <span className={cn("rounded-full border px-2 py-0.5 text-2xs font-semibold", asset.realWork ? "border-success/40 bg-success/10 text-success-foreground" : "border-border bg-muted text-muted-foreground")}>{asset.realWork ? "Composed from real photos" : "Composed"}</span>;
  if (asset.kind === "logo") return <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Logo</span>;
  return <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-2xs font-semibold text-success-foreground">Real {asset.kind === "video" ? "footage" : "job photo"}</span>;
}

function Meter({ label, used, reserved, limit }: { label: string; used: number; reserved: number; limit: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
      {label}: <span className="font-semibold text-strong tabular-nums">{used + reserved}</span> of {limit} this month
    </span>
  );
}

function useUpload() {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.creative.uploadUrl);
  return async (file: Blob, type: string) => {
    const url = await uploadUrl({ companyId });
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body: file });
    if (!response.ok) throw new InputNotice("The upload did not finish.");
    return ((await response.json()) as { storageId: string }).storageId as Id<"_storage">;
  };
}

/** Whether an ad or a post may use it, in the words that say what to do. Decided by people; read here. */
function wordsFor(asset: Asset): { words: string; tone: string } {
  if (asset.realWork && !asset.permitted) return { words: "Ask the customer first", tone: "bg-[#fff0d2] text-[#7a4600] dark:bg-[#40301a] dark:text-[#ffd79a]" };
  if (asset.adApproval?.state === "not_for_ads") return { words: "Kept out of ads", tone: "bg-[#efecf6] text-[#544c69] dark:bg-[#2a273b] dark:text-[#cdc7dc]" };
  if (asset.adApproval?.state === "approved") return { words: "OK to use", tone: "bg-[#dcf5e9] text-[#0b6a50] dark:bg-[#15382f] dark:text-[#7fe0ba]" };
  return { words: "You decide", tone: "bg-white text-[#2a1a55] dark:bg-[#1d1833] dark:text-[#ece6ff]" };
}

function Tile({ asset, onOpen }: { asset: Asset; onOpen: () => void }) {
  const use = wordsFor(asset);
  return (
    <button type="button" onClick={onOpen} aria-label={`${asset.label}. ${use.words}${asset.origin === "generated" ? ". AI generated" : ""}`} className="group relative block w-full overflow-hidden rounded-[1.5rem] bg-muted text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
      {asset.url ? (
        asset.kind === "video" ? (
          <video src={asset.url} muted playsInline preload="metadata" className="block w-full" aria-hidden />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- stored files at their own shape
          <img src={asset.url} alt="" loading="lazy" className="block min-h-28 w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none" />
        )
      ) : (
        <span className="grid h-40 place-items-center text-sm text-muted-foreground">Being checked</span>
      )}
      <span aria-hidden className="absolute inset-x-2.5 bottom-2.5 flex flex-wrap gap-1.5">
        <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", use.tone)}>{use.words}</span>
        {asset.origin === "generated" || asset.provenance === "generated" || asset.provenance === "mixed" ? <span className="rounded-full bg-[#22104f] px-2.5 py-1 text-xs font-semibold text-white">{asset.origin === "generated" ? "AI generated" : "Has AI pictures"}</span> : null}
        {asset.kind === "video" ? <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#2a1a55] dark:bg-[#1d1833] dark:text-[#ece6ff]">Video</span> : null}
      </span>
    </button>
  );
}

function Library({ assets, canSpend, onCompose, jobs, onGo, sets }: { /** Whether a whole set can be started here. */ sets: boolean; assets: Asset[]; canSpend: boolean; onCompose: (assetId: string) => void; jobs: number; onGo: (tab: Tab) => void }) {
  const { companyId } = useCompany();
  const upload = useUpload();
  const register = useMutation(api.creative.register);
  const grant = useMutation(api.creative.grantMarketingPermission);
  const withdraw = useMutation(api.creative.withdrawMarketingPermission);
  const reasons = useReasonPrompt();
  const archive = useMutation(api.creative.archive);
  const adUse = useMutation(api.marketingContent.setAssetAdUse);
  const importPhotos = useMutation(api.creative.importJobPhotos);
  const select = useMutation(api.creative.selectForCampaign);
  const drafts = useQuery(api.chatArtifacts.list, { companyId, paginationOpts: { numItems: 50, cursor: null } });
  const [now] = useState(() => Date.now());
  const visits = useQuery(api.jobs.list, { companyId, from: now - 90 * 86_400_000, to: now + 86_400_000, status: "completed" });
  const [kind, setKind] = useState<"image" | "video" | "logo">("image");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await work();
      if (done) setNotice(done);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const needing = assets.filter((asset) => asset.realWork && asset.origin === "original" && !asset.marketingPermission);
  const shown = asking && needing.length ? needing : assets;
  const asset = assets.find((row) => row.assetId === openId) ?? null;
  const campaigns = (drafts?.page ?? []).filter((row) => row.kind === "campaign" || row.kind === "plan" || row.kind === "proposal");
  return (
    <div className="grid gap-5">
      {reasons.element}
      {adding || assets.length === 0 ? (
        <section aria-label="Add pictures" className="rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs font-medium text-strong">
            Add
            <Select value={kind} onValueChange={(next) => setKind((next ?? "") as typeof kind)} options={[{ value: "image", label: "A photo of real work" }, { value: "video", label: "Real job footage" }, { value: "logo", label: "A logo or brand image" }]} density="compact" />
          </label>
          <Button variant="outline" loading={busy === "upload"} onClick={() => file.current?.click()}>
            <Upload className="size-4" aria-hidden /> Upload
          </Button>
          <input
            ref={file}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            accept={kind === "video" ? "video/mp4,video/quicktime,video/webm" : "image/jpeg,image/png,image/webp"}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (!chosen) return;
              void run("upload", async () => {
                const storageId = await upload(chosen, chosen.type);
                await register({ companyId, storageId, label: chosen.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Upload", kind });
              }, "Uploaded. Real work stays exactly as it was uploaded.");
            }}
          />
          <div className="ml-auto grid gap-1 text-xs font-medium text-strong">
            <span id="bring-in-visit-photos">Bring in a finished visit&apos;s photos</span>
            {/* Choosing a visit brings its photos in at once; the field goes back to blank for the next one. */}
            <Select
              aria-labelledby="bring-in-visit-photos"
              density="compact"
              className="max-w-xs"
              value={null}
              onValueChange={(jobId) => {
                if (jobId) void run("import", async () => setNotice(`${(await importPhotos({ companyId, jobId: jobId as Id<"jobs"> })).added} photo(s) added from the visit.`));
              }}
              loading={visits === undefined}
              options={(visits ?? []).map((visit) => ({ value: visit._id, label: `${new Date(visit.startsAt).toLocaleDateString()} · ${visit.serviceType}` }))}
              placeholder={visits === undefined ? "Loading visits…" : visits.length ? "Choose a completed visit" : "No completed visits in 90 days"}
              emptyText="No completed visits in 90 days."
              searchable="auto"
            />
          </div>
        </div>
        </section>
      ) : (
        <Button variant="outline" size="lg" className="justify-self-start max-sm:w-full" onClick={() => setAdding(true)}>
          <Upload className="size-4" aria-hidden /> Add pictures
        </Button>
      )}
      {notice ? (
        <p role="status" className="text-sm text-success-foreground">
          {notice}
        </p>
      ) : null}
      {asset ? null : <FormError message={error} />}
      {assets.length === 0 ? (
        <p className="rounded-[1.75rem] border border-dashed border-border bg-card px-5 py-12 text-center text-sm text-muted-foreground">No pictures yet. Upload real photos, bring in a visit&apos;s photos, or generate an illustration. Marketing never makes up a before-and-after or a testimonial; real results come only from your own photos.</p>
      ) : (
        <ul className="columns-2 gap-3 @3xl/main:columns-3 @3xl/main:gap-4 @5xl/main:columns-4">
          {shown.map((row) => (
            <li key={row.assetId} className="mb-3 break-inside-avoid @3xl/main:mb-4">
              <Tile asset={row} onOpen={() => setOpenId(row.assetId)} />
            </li>
          ))}
        </ul>
      )}
      <Doors label="More in Creative Studio" className="@2xl/main:grid-cols-3">
        <Door icon={Hand} title={asking ? "Show every picture" : "Need permission"} detail={needing.length ? `${needing.length} real ${needing.length === 1 ? "photo" : "photos"} to ask the customer about` : "None waiting"} flag={!asking && needing.length ? String(needing.length) : null} onPress={() => setAsking((before) => !before && needing.length > 0)} expanded={asking} />
        <Door icon={Sparkles} title="Make a new one" detail="From your photos, or with AI" onPress={() => onGo("compose")} />
        {sets ? <StartSetDoor onPress={() => onGo("set")} /> : null}
        <Door icon={RotateCcw} title="Being made" detail={jobs ? `${jobs} on the way` : "Nothing on the way"} onPress={() => onGo("jobs")} />
      </Doors>
      <Modal open={asset !== null} onClose={() => setOpenId(null)} title={asset?.label ?? "Picture"}>
        {asset ? (
          <div className="grid gap-4 text-sm">
            <div className="overflow-hidden rounded-2xl bg-muted">
              {asset.url ? (
                asset.kind === "video" ? (
                  <video src={asset.url} controls className="mx-auto max-h-[50vh] w-auto max-w-full" aria-label={asset.label} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- stored files, at their own shape
                  <img src={asset.url} alt={asset.label} className="mx-auto max-h-[50vh] w-auto max-w-full" />
                )
              ) : null}
            </div>
            <div className="grid justify-items-start gap-2.5">
              <Provenance asset={asset} />
                {asset.generation ? <p className="text-muted-foreground">“{asset.generation.prompt}”</p> : null}
                {asset.realWork && asset.origin === "original" ? (
                  asset.marketingPermission ? (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-success-foreground">
                      <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-3.5" aria-hidden /> May be used in marketing</span>
                      {canSpend ? (
                        <button type="button" onClick={() => void run(`withdraw-${asset.assetId}`, () => withdraw({ companyId, assetId: asset.assetId }), "Permission taken back. Ads made from it can't be used any more.")} className="font-medium text-muted-foreground underline-offset-2 hover:text-strong hover:underline">
                          Take it back
                        </button>
                      ) : null}
                    </p>
                  ) : canSpend ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const note = await reasons.ask({ title: "How was permission given?", description: `Recorded with ${asset.label}. Only then may it be used in marketing.`, label: "How permission was given", placeholder: "For example: customer agreed by email on May 3", confirmLabel: "Record permission" });
                        if (note) void run(`grant-${asset.assetId}`, () => grant({ companyId, assetId: asset.assetId, note }), "Permission recorded.");
                      }}
                      className="flex items-center gap-1 text-left font-medium text-warning-foreground underline-offset-2 hover:underline"
                    >
                      <Hand className="size-3.5" aria-hidden /> Record permission to use in marketing
                    </button>
                  ) : (
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <Lock className="size-3.5" aria-hidden /> No marketing permission yet
                    </p>
                  )
                ) : null}
                {asset.sources.length ? <p className="text-muted-foreground">Made from {asset.sources.length} other asset{asset.sources.length === 1 ? "" : "s"}; the originals are unchanged.</p> : null}
                <AdUse asset={asset} canDecide={canSpend} busy={busy === `ad-${asset.assetId}`} onDecide={(state) => void run(`ad-${asset.assetId}`, () => adUse({ companyId, assetId: asset.assetId as Id<"mediaAssets">, state }), state === "approved" ? "Approved for ads and posts. Nothing is published." : state === "not_for_ads" ? "Kept out of ads and posts." : "Decision cleared.")} />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {asset.kind !== "video" ? (
                    <Button size="xs" variant="outline" onClick={() => onCompose(asset.assetId)}>
                      Make an ad from it
                    </Button>
                  ) : null}
                  {asset.url ? (
                    <a href={asset.url} download className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-strong hover:border-brand-500/40 sm:h-6">
                      <Download className="size-3" aria-hidden /> Export
                    </a>
                  ) : null}
                  {canSpend && campaigns.length ? (
                    <Select
                      aria-label="Choose for a campaign draft"
                      density="compact"
                      className="max-w-[9rem] text-xs"
                      value={null}
                      onValueChange={(artifactId) => {
                        if (artifactId) void run(`select-${asset.assetId}`, () => select({ companyId, assetId: asset.assetId, artifactId }), "Chosen for the campaign draft. Nothing is published.");
                      }}
                      options={campaigns.map((draft) => ({ value: draft.artifactId, label: draft.title }))}
                      placeholder={asset.selectedFor.length ? `In ${asset.selectedFor.length} draft(s)` : "Use in a draft…"}
                    />
                  ) : null}
                  {canSpend ? (
                    <Button size="xs" variant="ghost" className="ml-auto" aria-label={`Archive ${asset.label}`} loading={busy === `archive-${asset.assetId}`} onClick={() => void run(`archive-${asset.assetId}`, async () => { await archive({ companyId, assetId: asset.assetId }); setOpenId(null); }, `“${asset.label}” archived. It stays under Archived and can be restored.`)}>
                      <FolderClosed className="size-3.5" aria-hidden /> Archive
                    </Button>
                  ) : null}
                </div>
            </div>
            <FormError message={error} />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

type Sheet = { a: HTMLImageElement | null; b: HTMLImageElement | null; logo: HTMLImageElement | null; caption: string; small: string };

/** Crops to fill a box without stretching: the photo's content is shown as it is, only framed. */
function cover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / image.width, h / image.height);
  const sw = w / scale;
  const sh = h / scale;
  context.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, w, h);
}

/** The words over as many lines as they need, two or three at most; the last is cut with an ellipsis rather than run off. */
function wrapWords(context: CanvasRenderingContext2D, text: string, width: number, most: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (!line || context.measureText(longer).width <= width) line = longer;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= most) return lines;
  const last = `${lines[most - 1]}…`;
  return [...lines.slice(0, most - 1), last];
}

function drawAd(context: CanvasRenderingContext2D, width: number, height: number, sheet: Sheet) {
  context.fillStyle = "#e9e1ff";
  context.fillRect(0, 0, width, height);
  const { a, b, logo } = sheet;
  const tall = height > width * 1.2;
  if (a && b) {
    if (tall) {
      cover(context, a, 0, 0, width, height / 2);
      cover(context, b, 0, height / 2, width, height / 2);
    } else {
      cover(context, a, 0, 0, width / 2, height);
      cover(context, b, width / 2, 0, width / 2, height);
    }
  } else if (a || b) cover(context, (a ?? b)!, 0, 0, width, height);
  const unit = Math.min(width, height);
  const pad = Math.round(unit * 0.065);
  if (a && b) {
    context.font = `600 ${Math.round(unit * 0.036)}px Inter, sans-serif`;
    const label = (text: string, x: number, y: number) => {
      const h = Math.round(unit * 0.062);
      context.fillStyle = "rgba(23,10,70,.82)";
      context.fillRect(x, y, context.measureText(text).width + h * 0.7, h);
      context.fillStyle = "#ffffff";
      context.fillText(text, x + h * 0.35, y + h * 0.7);
    };
    label("Before", pad, pad);
    label("After", tall ? pad : width / 2 + pad, tall ? height / 2 + pad : pad);
  }
  // Words sit on a shade drawn over the lower part, so they read on any photo. The photo itself isn't changed.
  const size = Math.round(unit * (tall ? 0.092 : 0.085));
  const smallSize = Math.round(size * 0.46);
  const room = width - pad * 2 - (logo ? size * 2.2 : 0);
  context.font = `700 ${size}px Inter, sans-serif`;
  const lines = wrapWords(context, sheet.caption, room, tall ? 4 : 2);
  const block = lines.length * size * 1.08 + (sheet.small ? smallSize * 1.9 : 0) + pad;
  const top = Math.max(0, height - block - unit * 0.2);
  const shade = context.createLinearGradient(0, top, 0, height);
  shade.addColorStop(0, "rgba(23,10,70,0)");
  shade.addColorStop(0.45, "rgba(23,10,70,.7)");
  shade.addColorStop(1, "rgba(23,10,70,.94)");
  context.fillStyle = shade;
  context.fillRect(0, top, width, height - top);
  context.fillStyle = "#ffffff";
  lines.forEach((text, index) => context.fillText(text, pad, height - block + size * 0.86 + index * size * 1.08, room));
  if (sheet.small) {
    context.font = `500 ${smallSize}px Inter, sans-serif`;
    context.fillText(sheet.small, pad, height - pad * 0.95, room);
  }
  if (logo) {
    const box = size * 1.9;
    const scale = Math.min(box / logo.width, box / logo.height);
    context.drawImage(logo, width - pad - logo.width * scale, height - pad - logo.height * scale, logo.width * scale, logo.height * scale);
  }
}

const FORMATS = [
  { id: "1080x1920", label: "Story", hint: "Instagram and Facebook stories", width: 1080, height: 1920, box: "w-[38%] max-w-44 @3xl/main:w-52 @3xl/main:max-w-none" },
  { id: "1080x1080", label: "Square", hint: "Posts and most ads", width: 1080, height: 1080, box: "w-[52%] max-w-64 @3xl/main:w-72 @3xl/main:max-w-none" },
  { id: "1200x628", label: "Wide", hint: "Link ads and Google", width: 1200, height: 628, box: "w-full max-w-sm @3xl/main:w-80 @3xl/main:max-w-none" },
] as const;
type Format = (typeof FORMATS)[number]["id"];

/** Real-job creatives, composed by code in the browser, in every size at once. The original photos are drawn, never changed. */
function Composer({ assets, initial }: { assets: Asset[]; initial: string | null }) {
  const { companyId, name } = useCompany();
  const upload = useUpload();
  const register = useMutation(api.creative.register);
  const images = useMemo(() => assets.filter((asset) => asset.kind !== "video" && asset.url), [assets]);
  const photos = images.filter((asset) => asset.kind !== "logo");
  // Opens with a photo that may be used, so there is something to see; choosing "None" is a choice and stays.
  const [picked, setBefore] = useState<string | null>(initial);
  const before = picked ?? photos.find((asset) => asset.adApproval?.state !== "not_for_ads" && !(asset.realWork && asset.origin === "original" && !asset.marketingPermission))?.assetId ?? "";
  const [after, setAfter] = useState<string>("");
  const [logo, setLogo] = useState<string>("");
  const [caption, setCaption] = useState("");
  const [offer, setOffer] = useState("");
  const [cta, setCta] = useState("Book your clean today");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<Format | "all" | null>(null);
  const canvases = useRef<Partial<Record<Format, HTMLCanvasElement | null>>>({});
  const chosen = [before, after, logo].filter(Boolean).map((id) => images.find((asset) => asset.assetId === id)).filter((asset): asset is Asset => Boolean(asset));
  const blocked = chosen.find((asset) => asset.realWork && asset.origin === "original" && !asset.marketingPermission);
  const words = caption || (before && after ? "Before and after, by our own team" : "");
  const small = [offer, cta].filter(Boolean).join(" · ");
  const [one, two, brand] = [before, after, logo].map((id) => images.find((asset) => asset.assetId === id)?.url ?? null);

  useEffect(() => {
    let cancelled = false;
    const load = (url: string | null) =>
      url
        ? new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.onload = () => resolve(image);
            image.onerror = () => reject(new InputNotice("An image could not be loaded for composing."));
            image.src = url;
          })
        : Promise.resolve(null);
    Promise.all([load(one), load(two), load(brand)])
      .then(([a, b, c]) => {
        if (cancelled) return;
        for (const format of FORMATS) {
          const context = canvases.current[format.id]?.getContext("2d");
          if (context) drawAd(context, format.width, format.height, { a, b, logo: c, caption: words.slice(0, 80), small: small.slice(0, 100) });
        }
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("The preview could not be drawn. Check the image and try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [one, two, brand, words, small]);

  const saveOne = async (format: (typeof FORMATS)[number]) => {
    const target = canvases.current[format.id];
    const blob = target ? await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/png")) : null;
    if (!blob) throw new InputNotice("The composition could not be saved from this browser.");
    const storageId = await upload(blob, "image/png");
    await register({ companyId, storageId, label: `${(words || "Composition").slice(0, 100)} (${format.label.toLowerCase()})`, kind: "image", composedFrom: chosen.map((asset) => asset.assetId), layout: JSON.stringify({ format: format.id, caption: words, offer, cta, before, after, logo }) });
  };
  const save = async (which: Format | "all") => {
    if (busy || !chosen.length || blocked) return;
    setBusy(which);
    setError(null);
    setSaved(null);
    const wanted = FORMATS.filter((format) => which === "all" || format.id === which);
    let done = 0;
    try {
      for (const format of wanted) {
        await saveOne(format);
        done += 1;
      }
      setSaved(`${done === 1 ? "Saved" : `All ${done} saved`} to your pictures. The original photos are unchanged.`);
    } catch (caught) {
      // Says what did save, so nothing is made twice by pressing again.
      setError(`${done ? `${wanted.slice(0, done).map((format) => format.label).join(" and ")} saved. The rest didn't: ` : ""}${messageOf(caught)}`);
    } finally {
      setBusy(null);
    }
  };

  const ready = (Boolean(before) || Boolean(after)) && !blocked;
  const strip = (label: string, value: string, set: (value: string) => void, none: string) => (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-strong">{label}</legend>
      <div className="mt-2 flex gap-2.5 overflow-x-auto p-1 [scrollbar-width:thin]">
        <button type="button" aria-pressed={!value} onClick={() => set("")} className={cn("grid size-16 shrink-0 place-items-center rounded-2xl bg-muted px-1 text-center text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", !value && "ring-3 ring-brand-500")}>
          {none}
        </button>
        {photos.map((asset) => (
          <button key={asset.assetId} type="button" aria-pressed={value === asset.assetId} aria-label={`${asset.label}${asset.origin === "generated" ? ", AI generated" : asset.realWork ? ", real work" : ""}`} onClick={() => set(asset.assetId)} className={cn("size-16 shrink-0 overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", value === asset.assetId && "ring-3 ring-brand-500")}>
            {/* eslint-disable-next-line @next/next/no-img-element -- stored files, tiny preview */}
            <img src={asset.url ?? ""} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        ))}
      </div>
    </fieldset>
  );
  return (
    <div className="grid gap-5">
      <section aria-label="Every size" className="rounded-[2rem] bg-[linear-gradient(160deg,#efe8ff,#c9b5ff)] p-4 sm:p-8 dark:bg-[linear-gradient(160deg,#392a6b,#231a45)]">
        <ul className="flex flex-wrap items-center justify-center gap-4 @3xl/main:gap-8">
          {FORMATS.map((format) => (
            <li key={format.id} className={cn("min-w-0", format.box)}>
              <canvas
                ref={(node) => {
                  canvases.current[format.id] = node;
                }}
                width={format.width}
                height={format.height}
                role="img"
                aria-label={`${format.label} preview, ${format.width} by ${format.height}`}
                className="block h-auto w-full rounded-[1.35rem] shadow-[0_24px_40px_-24px_rgb(43_20_120/.7)]"
              />
              <span className="mt-2.5 flex items-center justify-between gap-2 text-[#2a1a55] dark:text-white">
                <span className="min-w-0 text-sm leading-tight font-semibold">
                  {format.label}
                  <span className="block text-xs font-normal opacity-85 max-sm:hidden">{format.hint}</span>
                </span>
                <Button size="sm" variant="outline" className="max-sm:h-11" aria-label={`Save the ${format.label.toLowerCase()} one`} disabled={!ready || busy !== null} loading={busy === format.id} onClick={() => void save(format.id)}>
                  Save
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="lg" variant="primary" loading={busy === "all"} disabled={!ready || busy !== null} onClick={() => void save("all")} className="max-sm:w-full">
          Save all three
        </Button>
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">Photos are framed and cropped to fit, never retouched. The text is drawn exactly as typed.</p>
      </div>
      {saved ? (
        <p role="status" className="text-sm text-success-foreground">
          {saved}
        </p>
      ) : null}
      <FormError message={error} />
      {blocked ? <p className="rounded-2xl bg-warning/12 px-4 py-3 text-sm text-strong">“{blocked.label}” is a real job photo without marketing permission. Record permission under Pictures first.</p> : null}
      {chosen.some((asset) => asset.origin === "generated") && chosen.some((asset) => asset.realWork) ? <p className="rounded-2xl bg-warning/12 px-4 py-3 text-sm text-strong">This mixes real photos with an AI-generated image. Do not present it as a real before and after.</p> : null}
      <section aria-label="What goes in it" className="grid gap-5 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) @3xl/main:grid-cols-2 sm:p-6">
        {photos.length ? (
          <div className="grid min-w-0 content-start gap-4">
            {strip("Photo", before, setBefore, "None")}
            {strip("A second one, for before and after", after, setAfter, "Just one")}
            <label className="grid gap-1.5 text-sm font-medium text-strong">
              Logo
              <Select value={logo} onValueChange={(next) => setLogo(next ?? "")} options={images.map((asset) => ({ value: asset.assetId, label: `${asset.label} (${asset.origin === "generated" ? "AI generated" : asset.realWork ? "real" : asset.kind})` }))} emptyLabel="None" placeholder="None" searchable="auto" />
            </label>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pictures yet. Add photos of your real work under Pictures, then make every size here.</p>
        )}
        <div className="grid content-start gap-4">
          <Field label="Words on it" hint={before && after && !caption ? `Left blank, it says “${words}”.` : `${name} isn't added for you. Write it, or add your logo.`}>
            <TextInput value={caption} maxLength={80} onChange={(event) => setCaption(event.target.value)} />
          </Field>
          <Field label="Offer" hint="Exactly as it should read.">
            <TextInput value={offer} maxLength={60} onChange={(event) => setOffer(event.target.value)} placeholder="$40 off your first deep clean" />
          </Field>
          <Field label="What to do next">
            <TextInput value={cta} maxLength={40} onChange={(event) => setCta(event.target.value)} />
          </Field>
        </div>
      </section>
    </div>
  );
}

function Generator({ assets, allowance }: { assets: Asset[]; allowance: { images: { used: number; reserved: number; limit: number }; videos: { used: number; reserved: number; limit: number }; imageGeneration: boolean; videoGeneration: boolean; canSpend: boolean } }) {
  const { companyId } = useCompany();
  const quote = useMutation(api.creative.quoteGeneration);
  const generate = useMutation(api.creative.generate);
  /** A price the server gave that isn't the one on the screen: shown, and approved only by pressing again. */
  const [repriced, setRepriced] = useState<number | null>(null);
  const [kind, setKind] = useState<"image_generate" | "image_edit" | "video_generate">("image_generate");
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<"1024x1024" | "1536x1024" | "1024x1536">("1024x1024");
  const [count, setCount] = useState(1);
  const [fast, setFast] = useState(false);
  const [aspect, setAspect] = useState<"16:9" | "9:16">("9:16");
  const [duration, setDuration] = useState(6);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const editable = assets.filter((asset) => asset.kind !== "video" && !asset.realWork);
  const isVideo = kind === "video_generate";
  const off = isVideo ? !allowance.videoGeneration : !allowance.imageGeneration;
  // The exact credits for this exact setup, before anything is generated.
  const estimate = useQuery(api.billingUsage.estimate, {
    companyId,
    task: isVideo ? "video_generation" : kind === "image_edit" ? "image_edit" : "image_generation",
    units: isVideo || kind === "image_edit" ? 1 : count,
    ...(isVideo ? { durationSeconds: duration } : { size, fast: kind === "image_generate" ? fast : undefined }),
  });
  const shown = repriced ?? (estimate?.ok ? estimate.credits : null);
  return (
    <Panel title="Generate an illustration or a promotional video">
      <form
        className="grid max-w-2xl gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          setDone(null);
          const request = { kind, prompt, sources: source ? [source] : [], params: isVideo ? { aspectRatio: aspect, durationSeconds: duration } : { size, n: kind === "image_edit" ? 1 : count, fast: kind === "image_generate" ? fast : undefined } };
          quote({ companyId, request })
            .then(async (price) => {
              if (price.credits !== shown) {
                setRepriced(price.credits);
                throw new InputNotice(`This now uses ${price.credits.toLocaleString("en-US")} credits. Press Generate again if that's fine. Nothing was started.`);
              }
              await generate({ companyId, ...request, quote: { quoteId: price.quoteId, fingerprint: price.fingerprint } });
              setRepriced(null);
              setDone("Started. It appears under Being made and then under Pictures when the provider finishes. You can leave this page.");
            })
            .catch((caught: unknown) => setError(messageOf(caught)))
            .finally(() => setBusy(false));
        }}
      >
        <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Generated media is labelled as AI generated everywhere it appears and is never real before/after evidence. Real job photos cannot be sent for generation or editing; compose them instead.</p>
        <SegmentedControl label="What to make" hideLabel density="compact" value={kind} options={[{ id: "image_generate", label: "New image" }, { id: "image_edit", label: "Edit an image" }, { id: "video_generate", label: "Video" }]} onChange={setKind} />
        <label className="grid gap-1 text-xs font-medium text-strong">
          Prompt
          <textarea value={prompt} maxLength={4000} rows={4} onChange={(event) => setPrompt(event.target.value)} placeholder={isVideo ? "A bright, tidy living room in morning light, slow camera pan, no people" : "A friendly illustration of a sparkling kitchen, flat style, brand purple accents"} className="rounded-xl border border-field bg-(--field-bg) p-3 text-base sm:text-sm placeholder:text-placeholder" />
        </label>
        {kind === "image_edit" || isVideo ? (
          <label className="grid gap-1 text-xs font-medium text-strong">
            {isVideo ? "Start from an image (optional)" : "Image to edit"}
            <Select value={source} onValueChange={(next) => setSource(next ?? "")} options={editable.map((asset) => ({ value: asset.assetId, label: asset.label }))} emptyLabel={isVideo ? "No image" : "Choose a generated image or logo"} placeholder={isVideo ? "No image" : "Choose a generated image or logo"} searchable="auto" density="compact" />
          </label>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {isVideo ? (
            <>
              <label className="grid gap-1 text-xs font-medium text-strong">
                Shape
                <Select value={aspect} onValueChange={(next) => setAspect((next ?? "") as typeof aspect)} options={[{ value: "9:16", label: "Vertical 9:16" }, { value: "16:9", label: "Wide 16:9" }]} density="compact" />
              </label>
              <label className="grid gap-1 text-xs font-medium text-strong">
                Length
                <Select value={String(duration)} onValueChange={(next) => setDuration(Number(next ?? ""))} options={[4, 6, 8, 10].map((seconds) => ({ value: String(seconds), label: `${seconds} seconds` }))} density="compact" />
              </label>
            </>
          ) : (
            <>
              <label className="grid gap-1 text-xs font-medium text-strong">
                Size
                <Select value={size} onValueChange={(next) => setSize((next ?? "") as typeof size)} options={[{ value: "1024x1024", label: "Square" }, { value: "1536x1024", label: "Landscape" }, { value: "1024x1536", label: "Portrait" }]} density="compact" />
              </label>
              {kind === "image_generate" ? (
                <>
                  <label className="grid gap-1 text-xs font-medium text-strong">
                    Variants
                    <Select value={String(count)} onValueChange={(next) => setCount(Number(next ?? ""))} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))} density="compact" />
                  </label>
                  <label className="flex items-center gap-2 self-end pb-2 text-xs font-medium text-strong">
                    <Checkbox checked={fast} onCheckedChange={(checked) => setFast(checked)} /> Fast variants
                  </label>
                </>
              ) : null}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="gradient" loading={busy} disabled={!prompt.trim() || !allowance.canSpend || off || (kind === "image_edit" && !source) || estimate?.ok === false}>
            <Sparkles className="size-4" aria-hidden /> Generate
          </Button>
          {estimate ? (
            <span role="status" className={cn("text-xs font-medium", estimate.ok ? "text-strong" : "text-warning-foreground")}>
              {estimate.ok ? `Uses exactly ${(shown ?? estimate.credits).toLocaleString("en-US")} Selestial Credits.` : estimate.message}
            </span>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {isVideo ? `Uses 1 of ${allowance.videos.limit} videos this month.` : `Uses ${kind === "image_edit" ? 1 : count} of ${allowance.images.limit} images this month.`}
          </span>
        </div>
        {!allowance.canSpend ? <p className="text-xs text-muted-foreground">Owners and Managers start generations.</p> : null}
        {off ? <p className="text-xs text-warning-foreground">The Owner has switched this off in Settings › AI &amp; usage.</p> : null}
        {done ? (
          <p role="status" className="text-xs text-success-foreground">
            {done}
          </p>
        ) : null}
        <FormError message={error} />
      </form>
    </Panel>
  );
}

const JOB_WORDS: Record<string, string> = { queued: "Waiting to start", running: "Working", completed: "Done", failed: "Failed", uncertain: "Unclear: not sent again", cancel_requested: "Stopping", cancelled: "Stopped" };

function Jobs({ assets, canSpend }: { assets: Asset[]; canSpend: boolean }) {
  const { companyId } = useCompany();
  const jobs = useQuery(api.creative.jobs, { companyId });
  const cancel = useMutation(api.creative.cancel);
  const quote = useMutation(api.creative.quoteGeneration);
  const regenerate = useMutation(api.creative.regenerate);
  const [again, setAgain] = useState<{ jobId: string; quoteId: Id<"creativeQuotes">; fingerprint: string; credits: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = useMemo(() => new Map(assets.map((asset) => [asset.assetId, asset])), [assets]);
  if (!jobs) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (jobs.length === 0) return <p className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">No generations yet.</p>;
  const run = (work: Promise<unknown>) => {
    setBusy(true);
    setError(null);
    work.catch((caught: unknown) => setError(messageOf(caught))).finally(() => setBusy(false));
  };
  return (
    <div className="grid gap-3">
      <FormError message={error} />
      {jobs.map((job) => (
        <section key={job.jobId} className="rounded-2xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            {job.state === "running" || job.state === "queued" || job.state === "cancel_requested" ? <Spinner className="size-4 text-brand-300" /> : job.state === "completed" ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <X className="size-4 text-muted-foreground" aria-hidden />}
            <span className={cn("text-sm font-semibold text-strong", job.state === "running" && "live-shimmer-text")}>{JOB_WORDS[job.state] ?? job.state}</span>
            <span className="text-xs text-muted-foreground">
              {job.kind === "video_generate" ? "Video" : job.kind === "image_edit" ? "Image edit" : "Image"} · prompt v{job.promptVersion}
            </span>
            <span className="ml-auto flex gap-1.5">
              {canSpend && job.canCancel ? (
                <Button size="xs" variant="ghost" onClick={() => cancel({ companyId, jobId: job.jobId as Id<"mediaJobs"> }).catch((caught: unknown) => setError(messageOf(caught)))}>
                  Stop
                </Button>
              ) : null}
              {canSpend && (job.state === "completed" || job.state === "failed") ? (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => run(quote({ companyId, again: job.jobId as Id<"mediaJobs"> }).then((price) => setAgain({ jobId: job.jobId, quoteId: price.quoteId, fingerprint: price.fingerprint, credits: price.credits })))}>
                  <RotateCcw className="size-3" aria-hidden /> Make another
                </Button>
              ) : null}
            </span>
          </div>
          <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">“{job.prompt}”</p>
          {again?.jobId === job.jobId ? (
            <div role="status" className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl bg-brand-soft px-3 py-2 text-sm text-strong">
              <span className="mr-auto">Uses exactly {again.credits.toLocaleString("en-US")} credits. Nothing has started.</span>
              <Button size="xs" variant="ghost" className="max-sm:h-11" onClick={() => setAgain(null)}>Not now</Button>
              <Button size="xs" variant="primary" className="max-sm:h-11" loading={busy} onClick={() => run(regenerate({ companyId, jobId: job.jobId as Id<"mediaJobs">, quote: { quoteId: again.quoteId, fingerprint: again.fingerprint } }).then(() => setAgain(null)))}>Make it</Button>
            </div>
          ) : null}
          {job.error ? <p className="mt-1.5 text-xs text-strong">{job.error}</p> : null}
          {job.outputs.length ? (
            <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Variants to compare">
              {job.outputs.map((id) => {
                const asset = byId.get(id);
                return (
                  <li key={id} className="overflow-hidden rounded-xl border border-border">
                    {asset?.url ? (
                      asset.kind === "video" ? (
                        <video src={asset.url} controls className="aspect-square w-full object-cover" aria-label={asset.label} />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- stored files
                        <img src={asset.url} alt={asset.label} className="aspect-square w-full object-cover" />
                      )
                    ) : (
                      <div className="flex aspect-square items-center justify-center text-xs text-muted-foreground">Archived</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ))}
    </div>
  );
}

/** Whether an asset may be used in ads and posts: an Owner or Manager decides. Real work needs permission first. */
function AdUse({ asset, canDecide, busy, onDecide }: { asset: Asset; canDecide: boolean; busy: boolean; onDecide: (state: "approved" | "not_for_ads" | "undecided") => void }) {
  const needsPermission = asset.realWork && !asset.permitted;
  const state = asset.adApproval?.state ?? null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={cn("inline-flex items-center gap-1", state === "approved" ? "text-success-foreground" : state === "not_for_ads" ? "text-muted-foreground" : "text-muted-foreground")}>
        <ShieldCheck className="size-3.5" aria-hidden />
        {state === "approved" ? `Approved for ads and posts${asset.origin === "generated" ? ", labelled generated" : ""}` : state === "not_for_ads" ? "Not for ads or posts" : "Ads and posts: not decided"}
      </span>
      {canDecide ? (
        state ? (
          <button type="button" disabled={busy} onClick={() => onDecide("undecided")} className="font-medium text-brand-300 underline-offset-2 hover:underline disabled:opacity-60">
            Change
          </button>
        ) : (
          <>
            <button type="button" disabled={busy || needsPermission} title={needsPermission ? "Record the customer's permission first." : undefined} onClick={() => onDecide("approved")} className="font-medium text-brand-300 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline">
              Approve
            </button>
            <button type="button" disabled={busy} onClick={() => onDecide("not_for_ads")} className="font-medium text-muted-foreground underline-offset-2 hover:text-strong hover:underline disabled:opacity-60">
              Keep out
            </button>
          </>
        )
      ) : null}
    </div>
  );
}

/** What was archived, readable, and restorable by an Owner or Manager. Archiving never deletes a file. */
function Archived({ canRestore }: { canRestore: boolean }) {
  const { companyId } = useCompany();
  const archived = usePaginatedQuery(api.creative.library, { companyId, archived: true }, { initialNumItems: 24 });
  const restore = useMutation(api.creative.restore);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = archived.results as Asset[];
  if (archived.status === "LoadingFirstPage") return null;
  if (!rows.length) return null;
  return (
    <details className="rounded-2xl border border-border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-strong">Archived ({rows.length}{archived.status === "CanLoadMore" ? "+" : ""})</summary>
      <ul className="grid gap-2 border-t border-border p-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((asset) => (
          <li key={asset.assetId} className="flex items-center gap-2 rounded-xl border border-border p-2 text-xs">
            {asset.url && asset.kind !== "video" ? (
              // eslint-disable-next-line @next/next/no-img-element -- stored files, tiny preview
              <img src={asset.url} alt="" className="size-10 shrink-0 rounded-md object-cover opacity-80" />
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-strong">{asset.label}</span>
              <Provenance asset={asset} />
            </span>
            {canRestore ? (
              <Button
                size="xs"
                variant="outline"
                loading={busy === asset.assetId}
                onClick={async () => {
                  setBusy(asset.assetId);
                  setError(null);
                  try {
                    await restore({ companyId, assetId: asset.assetId });
                  } catch (caught) {
                    setError(messageOf(caught));
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                Restore
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {archived.status === "CanLoadMore" ? (
        <div className="px-3 pb-3">
          <Button size="xs" variant="outline" onClick={() => archived.loadMore(24)}>
            Show more
          </Button>
        </div>
      ) : null}
      <div className="px-3 pb-3">
        <FormError message={error} />
      </div>
    </details>
  );
}

function useTab(): { tab: Tab; month: string | null; setId: string | null; go: (tab: Tab, extra?: Record<string, string>) => void } {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const month = params.get("month");
  return {
    tab: isTab(raw) ? raw : "assets",
    month: month && /^\d{4}-\d{2}$/.test(month) ? month : null,
    setId: params.get("set") || null,
    go: (next, extra = {}) => {
      const query = new URLSearchParams(next === "assets" ? {} : { view: next, ...extra });
      router.replace(query.size ? `${pathname}?${query}` : pathname, { scroll: false });
    },
  };
}

/**
 * Creative Studio: real-job creatives composed from the company's own photos, and generated media, kept visibly
 * apart; which of them may be used in ads and posts; and the month's organic content plan. Under Marketing.
 */
export function CreativeStudio() {
  const { companyId, timezone } = useCompany();
  const allowance = useQuery(api.creative.allowance, { companyId });
  const library = usePaginatedQuery(api.creative.library, { companyId }, { initialNumItems: 48 });
  const { tab, month, setId, go } = useTab();
  const sets = useQuery(api.creativeSets.list, { companyId });
  /** Off, and none made before: the studio is exactly as it was. */
  const showSets = Boolean(sets && (sets.on || sets.sets.length));
  const [composeFrom, setComposeFrom] = useState<string | null>(null);
  const making = useQuery(api.creative.jobs, { companyId });
  const assets = library.results as Asset[];
  const group = GROUPS.find((row) => row.tabs.some((option) => option.id === tab))!;
  const more = library.status === "CanLoadMore";
  const jobs = (making ?? []).filter((job) => job.state === "queued" || job.state === "running").length;
  const title = tab === "assets" ? (library.status === "LoadingFirstPage" ? "Your pictures" : assets.length ? `${assets.length}${more ? "+" : ""} ${assets.length === 1 ? "picture" : "pictures"} to use.` : "No pictures yet.") : tab === "compose" ? "One photo. Every size." : tab === "generate" ? "Describe it. AI draws it." : tab === "jobs" ? (jobs ? `${jobs} being made.` : "Nothing being made.") : tab === "publishing" ? "Where your posts go." : null;
  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Creative Studio" className={trayGroup}>
          {GROUPS.map((option) => {
            const Icon = option.icon;
            const on = option.id === group.id;
            return (
              <button key={option.id} type="button" role="tab" aria-selected={on} onClick={() => go(option.tabs[0].id)} className={cn("inline-flex h-10 items-center gap-1.5 rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium sm:h-9", on ? trayOn : "text-muted-foreground hover:text-strong")}>
                <Icon className="size-4" aria-hidden />
                {option.label}
              </button>
            );
          })}
        </div>
        {allowance && group.id === "make" ? (
          <span className="flex flex-wrap gap-2">
            <Meter label="Images" used={allowance.images.used} reserved={allowance.images.reserved} limit={allowance.images.limit} />
            <Meter label="Videos" used={allowance.videos.used} reserved={allowance.videos.reserved} limit={allowance.videos.limit} />
          </span>
        ) : null}
      </div>
      {title ? <Headline over="Creative Studio" title={title} className="mb-0" /> : null}
      {group.tabs.length > 1 ? (
        <nav aria-label={group.label} className="flex flex-wrap gap-2">
          {group.tabs.filter((option) => option.id !== "set" || showSets || tab === "set").map((option) => (
            <button key={option.id} type="button" aria-current={option.id === tab ? "page" : undefined} onClick={() => go(option.id)} className={cn("inline-flex h-11 items-center rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:h-10", option.id === tab ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:bg-state-hover hover:text-strong")}>
              {option.label}
            </button>
          ))}
        </nav>
      ) : null}
      {tab === "assets" ? (
        <>
          <LaunchDrafts />
          <Library
            assets={assets}
            canSpend={allowance?.canSpend ?? false}
            jobs={jobs}
            sets={sets?.on ?? false}
            onGo={go}
            onCompose={(assetId) => {
              setComposeFrom(assetId);
              go("compose");
            }}
          />
          {more ? (
            <Button variant="outline" className="justify-self-center" onClick={() => library.loadMore(48)}>
              Show more
            </Button>
          ) : null}
          <Archived canRestore={allowance?.canSpend ?? false} />
        </>
      ) : null}
      {tab === "plan" ? <ContentPlanView assets={assets} month={month ?? monthNow(timezone)} onMonth={(next) => go("plan", { month: next })} /> : null}
      {tab === "publishing" ? <PublishingView /> : null}
      {tab === "compose" ? <Composer key={composeFrom ?? "none"} assets={assets} initial={composeFrom} /> : null}
      {tab === "generate" && allowance ? <Generator assets={assets} allowance={allowance} /> : null}
      {tab === "set" ? <SetsView nav={{ setId, open: (next) => go("set", next ? { set: next } : {}) }} library={assets} /> : null}
      {tab === "jobs" ? <Jobs assets={assets} canSpend={allowance?.canSpend ?? false} /> : null}
    </div>
  );
}
