"use client";

/**
 * The ten drafts a launch makes: eight images and two videos, private to the company. Each can be seen at full size or
 * played, downloaded, given new words, or made again. Nothing here posts, starts an ad or costs anything.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Download, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";

type Draft = FunctionReturnType<typeof api.launchCreative.drafts>[number];

function Words({ draft, onDone }: { draft: Draft; onDone: () => void }) {
  const { companyId } = useCompany();
  const edit = useMutation(api.launchCreative.edit);
  const { busy, error, run } = useRun();
  const [hook, setHook] = useState(draft.hook);
  const [support, setSupport] = useState(draft.support);
  const [cta, setCta] = useState(draft.cta);
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await edit({ companyId, slot: draft.slot, hook, support, cta });
          onDone();
        });
      }}
    >
      <Field label="Headline">
        <TextInput value={hook} maxLength={70} onChange={(event) => setHook(event.target.value)} />
      </Field>
      <Field label="Line under it">
        <TextArea value={support} rows={2} maxLength={140} onChange={(event) => setSupport(event.target.value)} />
      </Field>
      <Field label="Button">
        <TextInput value={cta} maxLength={28} onChange={(event) => setCta(event.target.value)} />
      </Field>
      <p className="text-xs text-muted-foreground">Prices, discounts, guarantees and ratings need your own approved offer in Marketing. Making it again costs nothing.</p>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="sm" className="min-h-11 w-fit sm:min-h-8" loading={busy}>
        Save and make it again
      </Button>
    </form>
  );
}

function Card({ draft, canEdit }: { draft: Draft; canEdit: boolean }) {
  const { companyId } = useCompany();
  const redo = useMutation(api.launchCreative.redo);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const moving = draft.status === "queued" || draft.status === "drawing";
  const name = `${draft.video ? "Video" : "Image"}: ${draft.hook}`;
  return (
    <li className="grid min-w-0 content-start gap-2 rounded-xl border border-border p-2.5">
      <div className={`overflow-hidden rounded-lg bg-muted ${draft.video ? "aspect-[9/16]" : "aspect-[4/5]"}`}>
        {draft.url ? (
          draft.video ? (
            <video src={draft.url} controls muted playsInline preload="metadata" className="size-full object-contain" aria-label={name} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a private file with a short-lived address; the optimizer can't cache it.
            <img src={draft.url} alt={name} loading="lazy" className="size-full object-contain" />
          )
        ) : null}
      </div>
      <div className="grid gap-1">
        <p className="text-sm font-medium break-words text-strong">{draft.name}</p>
        {moving ? <StatusPill tone="working" label={draft.url ? "Making it again" : "Making it"} /> : draft.status === "failed" ? <StatusPill tone="failed" label="Didn't work" /> : null}
        {draft.problem && draft.status === "failed" ? <p className="text-xs text-muted-foreground">{draft.problem}</p> : null}
        {draft.destination ? <p className="text-xs break-all text-muted-foreground">Leads to {draft.destination.replace(/^https?:\/\//, "")}</p> : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {draft.url ? (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<a href={draft.url} download target="_blank" rel="noopener noreferrer" />} aria-label={`Download ${name}`}>
            <Download className="size-3.5" aria-hidden />
            Download
          </Button>
        ) : null}
        {canEdit && !moving ? (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setOpen(true)} aria-label={`Edit the words on ${name}`}>
            Edit words
          </Button>
        ) : null}
        {canEdit && !moving && draft.status === "failed" ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(() => redo({ companyId, slot: draft.slot }))} aria-label={`Make it again: ${name}`}>
            <RefreshCw className="size-3.5" aria-hidden />
            Make it again
          </Button>
        ) : null}
      </div>
      <FormError message={error} />
      <Modal open={open} onClose={() => setOpen(false)} title="Edit the words" description={draft.name}>
        <Words draft={draft} onDone={() => setOpen(false)} />
      </Modal>
    </li>
  );
}

export function LaunchDrafts() {
  const { companyId, role } = useCompany();
  const drafts = useQuery(api.launchCreative.drafts, { companyId });
  const update = useMutation(api.launchCreative.updateStyle);
  const { busy, error, run } = useRun();
  if (!drafts?.length) return null;
  const canEdit = role === "owner" || role === "manager";
  const ready = (video: boolean) => drafts.filter((row) => row.video === video && row.status === "ready").length;
  const newer = drafts.find((row) => row.newerStyle)?.newerStyle;
  return (
    <section aria-labelledby="launch-drafts-title" className="glass-card grid gap-3 rounded-2xl p-4 sm:p-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="launch-drafts-title" className="text-base font-semibold text-strong">
            Your launch drafts
          </h2>
          <p className="text-sm text-muted-foreground" role="status">
            {ready(false)} of 8 images ready, {ready(true)} of 2 videos ready. Private until you choose to use one.
          </p>
        </div>
        {newer && canEdit ? (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(() => update({ companyId }))}>
            Make both videos in “{newer}”
          </Button>
        ) : null}
      </header>
      <FormError message={error} />
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {drafts.map((draft) => (
          <Card key={draft.slot} draft={draft} canEdit={canEdit} />
        ))}
      </ul>
    </section>
  );
}
