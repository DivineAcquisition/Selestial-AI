"use client";

import { InputNotice } from "@/lib/app/request-error";

/**
 * Research Marketing can use, in Marketing's Playbook: the company's own records and Google reviews, a website check,
 * Google keyword ideas, what the Owner saw in the Meta Ad Library (how long an ad has run, nothing more), research
 * briefs already run, and files the Owner adds. Each finding says what it rests on. Anything from outside (a page,
 * an ad, a review, a file) is shown and read as data, never followed as an instruction.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";

import { BrandMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Panel } from "@/components/app/shell";
import { ExternalLink, Plus, Trash2, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BasisTag, plural, reasonOf, RunTrace } from "./shared";

type ResearchList = FunctionReturnType<typeof api.marketingResearch.list>;

const RUN_TITLES: Record<string, string> = { site_check: "Checking your website", keyword_ideas: "Asking Google for keyword ideas" };

export function MarketingResearch() {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketingResearch.list, { companyId });
  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const canWork = data.canEdit && data.agent.ok;
  const live = data.runs.filter((r) => r.state === "running" || r.state === "queued" || r.state === "failed");
  return (
    <Panel flush title="Research Marketing can use">
      <div className="grid gap-5 p-4 sm:p-5">
        <p className="text-sm text-muted-foreground">Drafts read these, with what each rests on. Pages, ads, reviews and files from outside are read as data, never as instructions. Nothing here uses credits.</p>
        {data.canEdit && !data.agent.ok ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm text-strong">{reasonOf(data.agent)} You can still add what you saw and files.</p> : null}
        {data.canEdit ? <Sources data={data} canWork={canWork} /> : null}
        {live.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {live.map((r) => (
              <RunTrace key={r.id} title={RUN_TITLES[r.key.split(":")[0]] ?? "Gathering research"} state={r.state} steps={r.steps} error={r.error} result={r.result} />
            ))}
          </div>
        ) : null}
        {data.rows.length ? (
          <ul className="grid gap-3">
            {data.rows.map((row) => (
              <ResearchCard key={row.id} row={row} canEdit={data.canEdit} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No research yet. Start with your own records: they are the strongest evidence Marketing has.</p>
        )}
      </div>
    </Panel>
  );
}

function Sources({ data, canWork }: { data: ResearchList; canWork: boolean }) {
  const { companyId } = useCompany();
  const ownRecords = useMutation(api.marketingResearch.gatherOwnRecords);
  const reviews = useMutation(api.marketingResearch.gatherReviews);
  const siteCheck = useMutation(api.marketingResearch.startSiteCheck);
  const keywords = useMutation(api.marketingResearch.startKeywordIdeas);
  const adoptBrief = useMutation(api.marketingResearch.adoptBrief);
  const { busy, error, run } = useRun();
  const [site, setSite] = useState(data.website ?? "");
  const [seeds, setSeeds] = useState("house cleaning, maid service");
  const [observing, setObserving] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Source title="Your records" body="Completed visits, top services and areas, and where inquiries come from, the last 90 days.">
          <Button size="sm" variant="outline" disabled={!canWork} loading={busy} onClick={() => void run(() => ownRecords({ companyId }))}>
            Read my records
          </Button>
        </Source>
        <Source title="Your Google reviews" body={data.reviewCount ? `${plural(data.reviewCount, "review")} read from Google Business Profile. Customers' own words are kept as written.` : "No reviews read yet. Connect Google Business Profile under Settings › Connected apps."}>
          <Button size="sm" variant="outline" disabled={!canWork || !data.reviewCount} loading={busy} onClick={() => void run(() => reviews({ companyId }))}>
            Read my reviews
          </Button>
        </Source>
        <Source title="Website or booking page check" body="Does it answer, work on a phone, lead to booking and keep an ad's tracking codes? One visit to the page.">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => siteCheck({ companyId, ...(site.trim() ? { url: site.trim() } : {}) }));
            }}
          >
            <TextInput aria-label="Address to check" className="min-w-0 flex-1" value={site} onChange={(event) => setSite(event.target.value)} placeholder="https://yourcompany.com" />
            <Button type="submit" size="sm" variant="outline" disabled={!canWork} loading={busy}>
              Check
            </Button>
          </form>
        </Source>
        <Source title="Google keyword ideas" body={data.keywords.ok ? `Estimates from Google's Keyword Planner, through ${data.keywords.account}. For the whole United States, not your area.` : data.keywords.why}>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => keywords({ companyId, seeds: seeds.split(",").map((s) => s.trim()).filter(Boolean) }));
            }}
          >
            <TextInput aria-label="Words people search for" className="min-w-0 flex-1" value={seeds} onChange={(event) => setSeeds(event.target.value)} />
            <Button type="submit" size="sm" variant="outline" disabled={!canWork || !data.keywords.ok} loading={busy}>
              Ask
            </Button>
          </form>
        </Source>
        <Source title="Meta Ad Library" body="Record an ad you saw on the Ad Library website. It shows how long an ad has run, not what it spent or earned, and is labelled that way.">
          <Button size="sm" variant="outline" onClick={() => setObserving(true)}>
            <Plus className="size-4" aria-hidden /> Add what I saw
          </Button>
        </Source>
        <Source title="Something you have" body="A flyer, a brand guide, a competitor's mailer. Kept as you give it; Marketing reads only your note on it.">
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Upload className="size-4" aria-hidden /> Add a file
          </Button>
        </Source>
      </div>
      {data.briefs.length ? (
        <div className="grid gap-2 rounded-xl border border-border p-3">
          <p className="text-sm font-medium text-strong">Research briefs you already ran</p>
          <ul className="grid gap-2">
            {data.briefs.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  {b.question} <span className="text-xs text-muted-foreground">· {b.geography} · {plural(b.findings, "finding")}</span>
                </span>
                <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => adoptBrief({ companyId, briefId: b.id }))}>
                  Use for Marketing
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormError message={error} />
      <ObservationForm open={observing} onClose={() => setObserving(false)} />
      <UploadForm open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function Source({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="grid content-between gap-2 rounded-xl border border-border p-3">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium text-strong">
          <BrandMark words={title} /> {title}
        </p>
        <p className="text-xs text-muted-foreground">{body}</p>
      </div>
      <div>{children}</div>
    </div>
  );
}

function ResearchCard({ row, canEdit }: { row: ResearchList["rows"][number]; canEdit: boolean }) {
  const { companyId, timezone } = useCompany();
  const remove = useMutation(api.marketingResearch.remove);
  const { busy, error, run } = useRun();
  return (
    <li className="grid gap-2 rounded-xl border border-border p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">
            {row.kindWords} · {longDay(row.observedAt, timezone)}
            {row.untrusted ? " · From outside: read as data" : ""}
          </p>
          <p className="text-sm font-semibold text-strong [overflow-wrap:anywhere]">{row.title}</p>
        </div>
        {canEdit ? (
          <Button size="xs" variant="ghost" aria-label={`Remove ${row.title}`} loading={busy} onClick={() => void run(() => remove({ companyId, researchId: row.id }))}>
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>
      {row.state !== "ready" ? <p className="text-sm text-strong">{row.note ?? "Nothing could be gathered."}</p> : null}
      {row.findings.length ? (
        <ul className="grid gap-1.5">
          {row.findings.map((f, i) => (
            <li key={`${i}:${f.statement}`} className="grid gap-0.5 text-sm">
              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="[overflow-wrap:anywhere]">{f.statement}</span>
                <BasisTag basis={f.basis} />
              </span>
              {f.detail ? <span className="text-xs text-muted-foreground">{f.detail}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-3 text-xs">
        {row.sourceUrl ? (
          <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline">
            Open the source <ExternalLink className="size-3" aria-hidden />
          </a>
        ) : null}
        {row.fileUrl ? (
          <a href={row.fileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline">
            Open the file <ExternalLink className="size-3" aria-hidden />
          </a>
        ) : null}
      </div>
      <FormError message={error} />
    </li>
  );
}

function ObservationForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const add = useMutation(api.marketingResearch.addObservation);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ advertiser: "", summary: "", startedOn: "", url: "", offer: "" });
  const set = (patch: Partial<typeof form>) => setForm((before) => ({ ...before, ...patch }));
  return (
    <Modal open={open} onClose={onClose} title="An ad you saw in the Meta Ad Library" description="The Ad Library shows when an ad started running. That it kept running is all it shows: not spend, clicks or bookings.">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await add({ companyId, advertiser: form.advertiser, summary: form.summary, startedOn: form.startedOn, ...(form.url.trim() ? { url: form.url.trim() } : {}), ...(form.offer.trim() ? { offer: form.offer.trim() } : {}) });
            setForm({ advertiser: "", summary: "", startedOn: "", url: "", offer: "" });
            onClose();
          });
        }}
      >
        <Field label="Advertiser">
          <TextInput value={form.advertiser} onChange={(event) => set({ advertiser: event.target.value })} required />
        </Field>
        <Field label="What the ad says or shows, in your words">
          <TextArea value={form.summary} onChange={(event) => set({ summary: event.target.value })} rows={3} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Started running on">
            <TextInput type="date" value={form.startedOn} onChange={(event) => set({ startedOn: event.target.value })} required />
          </Field>
          <Field label="Its offer (optional)">
            <TextInput value={form.offer} onChange={(event) => set({ offer: event.target.value })} placeholder="$50 off the first clean" />
          </Field>
        </div>
        <Field label="Ad Library link (optional)">
          <TextInput value={form.url} onChange={(event) => set({ url: event.target.value })} placeholder="https://www.facebook.com/ads/library/?id=…" />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function UploadForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.marketingResearch.uploadUrl);
  const addUpload = useMutation(api.marketingResearch.addUpload);
  const { busy, error, run } = useRun();
  const file = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  return (
    <Modal open={open} onClose={onClose} title="Add a file for Marketing" description="PNG, JPEG, WebP, PDF, text or CSV, 10 MB at most. The file is kept as you give it; Marketing reads only your note.">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const chosen = file.current?.files?.[0];
            if (!chosen) throw new InputNotice("Choose a file.");
            if (chosen.size > 10 * 1024 * 1024) throw new InputNotice("The file is larger than 10 MB.");
            const url = await uploadUrl({ companyId });
            const response = await fetch(url, { method: "POST", headers: { "Content-Type": chosen.type || "application/octet-stream" }, body: chosen });
            if (!response.ok) throw new InputNotice("The file didn't upload. Try again.");
            const { storageId } = (await response.json()) as { storageId: string };
            const added = await addUpload({ companyId, storageId: storageId as Id<"_storage">, title: title || chosen.name, note });
            if ("refused" in added) throw new InputNotice(added.refused);
            setTitle("");
            setNote("");
            onClose();
          });
        }}
      >
        <Field label="File">
          <input ref={file} type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv" className="text-sm" required />
        </Field>
        <Field label="Name">
          <TextInput value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Competitor's spring mailer" />
        </Field>
        <Field label="Your note: what Marketing should take from it">
          <TextArea value={note} onChange={(event) => setNote(event.target.value)} rows={3} />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Add
          </Button>
        </div>
      </form>
    </Modal>
  );
}
