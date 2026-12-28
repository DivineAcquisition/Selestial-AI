"use client";

/** Choosing a photo or a clip for an ad, or adding one. What each file is, and whether it may be used, is said on it. */
import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Check, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { lookAt, measure } from "@/lib/app/creative/make";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { focusRing } from "./shared";

export type LibraryAsset = FunctionReturnType<typeof api.creative.library>["page"][number];
export type Wanted = "photo" | "real_photo" | "clip" | "presenter" | "logo" | "finished_image" | "finished_video";
const isVideo = (wanted: Wanted) => wanted === "clip" || wanted === "presenter" || wanted === "finished_video";

/** Why this file can't be used for this, or null. The server decides again. */
function whyNot(asset: LibraryAsset, wanted: Wanted): string | null {
  if (asset.adApproval?.state === "not_for_ads") return "Kept out of ads";
  if (asset.realWork && asset.origin === "original" && !asset.marketingPermission) return "No permission yet";
  if (wanted === "real_photo" && (asset.containsGenerated || asset.origin !== "original")) return "Not an original photo";
  if (wanted === "clip" && asset.containsGenerated) return "AI-made";
  return null;
}

export function FilePicker({ wanted, value, onPick, label }: { wanted: Wanted; value: string | undefined; onPick: (id: string | undefined) => void; label: string }) {
  const { companyId } = useCompany();
  const library = usePaginatedQuery(api.creative.library, { companyId }, { initialNumItems: 60 });
  const [adding, setAdding] = useState(false);
  const rows = (library.results as LibraryAsset[]).filter((a) => (isVideo(wanted) ? a.kind === "video" : wanted === "logo" ? a.kind !== "video" : a.kind === "image") && !a.fromSet && (wanted !== "presenter" || a.origin === "generated"));
  return (
    <div className="grid gap-2.5" role="group" aria-label={label}>
      <p className="text-sm font-medium text-strong">{label}</p>
      {rows.length ? (
        <ul className="flex gap-2 overflow-x-auto p-1 pb-2">
          {value && (wanted === "logo" || wanted === "photo") ? (
            <li>
              <button type="button" onClick={() => onPick(undefined)} className={cn("grid size-20 place-items-center rounded-2xl border border-border bg-muted px-1 text-xs font-medium text-muted-foreground", focusRing)}>
                None
              </button>
            </li>
          ) : null}
          {rows.map((asset) => {
            const why = whyNot(asset, wanted);
            const on = value === asset.assetId;
            return (
              <li key={asset.assetId} className="w-20 shrink-0">
                <button type="button" aria-pressed={on} disabled={why !== null || !asset.url} aria-label={`${asset.label}. ${why ?? (asset.containsGenerated ? "AI-made" : asset.realWork ? "Real, with permission" : "Yours")}`} onClick={() => onPick(asset.assetId)} className={cn("block w-full text-left disabled:opacity-55", focusRing, "rounded-2xl")}>
                  <span className={cn("relative block size-20 overflow-hidden rounded-2xl bg-muted", on && "ring-3 ring-brand-500")}>
                    {asset.url ? (
                      asset.kind === "video" ? (
                        <video src={asset.url} muted playsInline preload="metadata" className="size-full object-cover" aria-hidden />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- stored files, tiny preview
                        <img src={asset.url} alt="" loading="lazy" className="size-full object-cover" />
                      )
                    ) : null}
                    {on ? (
                      <span aria-hidden className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-brand-500 text-white">
                        <Check className="size-3.5" />
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-1 block truncate text-xs text-strong">{asset.label}</span>
                  <span className={cn("block text-xs leading-tight", why ? "text-warning-foreground" : "text-muted-foreground")}>{why ?? (asset.containsGenerated ? "AI-made" : asset.realWork ? "Real" : "Yours")}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : library.status === "LoadingFirstPage" ? null : (
        <p className="text-sm text-muted-foreground">{isVideo(wanted) ? "No clip here yet." : "No photo here yet."}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {library.status === "CanLoadMore" ? (
          <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => library.loadMore(60)}>
            Show more
          </Button>
        ) : null}
        {!adding ? (
          <Button size="sm" variant="outline" className="max-sm:h-11" onClick={() => setAdding(true)}>
            <Upload className="size-4" aria-hidden /> {wanted === "presenter" ? "Bring in an AI clip" : isVideo(wanted) ? "Add a clip" : "Add a photo"}
          </Button>
        ) : null}
      </div>
      {adding ? <AddFile wanted={wanted} onDone={(id) => (setAdding(false), onPick(id))} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/**
 * Adds a file and says what it is. Something filmed or photographed needs the yes of whoever is in it or whose home it is.
 * Something made with AI is brought in as that, with the tool and the rights, and can never pass for real work.
 */
export function AddFile({ wanted, onDone, onClose }: { wanted: Wanted; onDone: (id: Id<"mediaAssets">, measured: { width: number; height: number; seconds?: number }) => void; onClose: () => void }) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.creative.uploadUrl);
  const register = useMutation(api.creative.register);
  const grant = useMutation(api.creative.grantMarketingPermission);
  const importGenerated = useMutation(api.creative.importGenerated);
  const { busy, error, run } = useRun();
  const [made, setMade] = useState<"real" | "ai">(wanted === "presenter" ? "ai" : "real");
  const [yes, setYes] = useState("");
  const [tool, setTool] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const video = isVideo(wanted);
  const logo = wanted === "logo";
  const asks = wanted === "photo" || wanted === "finished_image" || wanted === "finished_video";
  const ready = file && (logo || (yes.trim().length > 2 && (made === "real" || tool.trim().length > 1)));
  return (
    <div className="grid gap-3.5 rounded-2xl border border-border bg-muted/30 p-3.5">
      {asks ? <SegmentedControl label="What it is" density="compact" value={made} options={[{ id: "real", label: "Filmed or photographed" }, { id: "ai", label: "Made with AI" }]} onChange={setMade} /> : null}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="outline" className="max-sm:h-11" onClick={() => input.current?.click()}>
          <Upload className="size-4" aria-hidden /> {file ? "Choose another file" : "Choose a file"}
        </Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{file?.name ?? (video ? "MP4 or MOV, up to 200 MB" : "JPEG, PNG or WebP, up to 20 MB")}</span>
        <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label="File to add" accept={video ? "video/mp4,video/quicktime,video/webm" : "image/jpeg,image/png,image/webp"} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </div>
      {logo ? null : made === "ai" ? (
        <>
          <Field label="Which tool made it">
            <TextInput value={tool} maxLength={80} placeholder="Higgsfield" onChange={(event) => setTool(event.target.value)} />
          </Field>
          <Field label="Your right to use it in ads" hint="It is labelled AI-made on the ad and everywhere here. It can't show real work.">
            <TextInput value={yes} maxLength={300} placeholder="My plan includes commercial use, and the presenter isn't a real person" onChange={(event) => setYes(event.target.value)} />
          </Field>
        </>
      ) : (
        <Field label="Who said you may use it, and how" hint="Whoever is in it, and whoever's home it is. Kept with the file.">
          <TextInput value={yes} maxLength={300} placeholder="Customer agreed by text on May 3" onChange={(event) => setYes(event.target.value)} />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          loading={busy}
          disabled={!ready}
          className="max-sm:h-11"
          onClick={() =>
            void run(async () => {
              const chosen = file!;
              if (video && !(await lookAt(chosen)).readable) throw new InputNotice("This browser can't open that clip. Save it as an MP4 (H.264) and add it again. On an iPhone: Settings, Camera, Formats, Most Compatible.");
              const measured = await measure(chosen);
              const response = await fetch(await uploadUrl({ companyId }), { method: "POST", headers: { "Content-Type": chosen.type }, body: chosen });
              if (!response.ok) throw new InputNotice("The upload did not finish.");
              const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
              const label = chosen.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Upload";
              const id = made === "ai" && !logo ? await importGenerated({ companyId, storageId, label, tool, rights: yes }) : await register({ companyId, storageId, label, kind: logo ? "logo" : video ? "video" : "image" });
              if (made === "real" && !logo) await grant({ companyId, assetId: id, note: yes });
              onDone(id, measured);
            })
          }
        >
          Add it
        </Button>
        <Button variant="ghost" className="max-sm:h-11" onClick={onClose}>
          Never mind
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}
