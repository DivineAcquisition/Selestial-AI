"use client";

/**
 * HQ › Release notes: every update email and where it stands, and whether any may go at all (docs/releases/00-runbook.md).
 * Every change is on the weekly updates page. Only a major one, or one that affects someone's account, is emailed.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader, Panel } from "@/components/app/shell";
import { ChevronRight, PauseCircleIcon } from "@/components/icons";
import { ListSkeleton } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckboxRow } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import type { EditionStatus } from "../../../../convex/lib/releases/schema";
import { selectClass } from "../sales/shared";
import { AUDIENCE_LABEL, editionLabel, publicationWords, StatusBadge, type Overview } from "./shared";

const GROUPS: readonly { id: string; label: string; empty: string; statuses: readonly EditionStatus[] }[] = [
  { id: "waiting", label: "Waiting for a person", empty: "Nothing is waiting for anyone.", statuses: ["needs_review", "paused", "failed"] },
  { id: "drafts", label: "Drafts", empty: "No drafts.", statuses: ["draft"] },
  { id: "moving", label: "Approved and on its way", empty: "Nothing is approved right now.", statuses: ["approved", "scheduled", "sending"] },
  { id: "done", label: "Finished", empty: "Nothing has gone yet.", statuses: ["sent", "canceled"] },
];

/** Published without an email: there is nothing more to happen, so it is finished whatever its status still says. */
const finished = (row: Overview["editions"][number]) => row.mode === "publish_only" && row.publication.state === "live";
const inGroup = (row: Overview["editions"][number], group: (typeof GROUPS)[number]) => (finished(row) ? group.id === "done" : group.statuses.includes(row.status));

export function ReleaseQueue() {
  const data = useQuery(api.releases.overview, {});
  const [making, setMaking] = useState(false);
  return (
    <>
      <PageHeader
        title="Release notes"
        lead="Every change is on the weekly updates page. Email the major ones here. One goes only after someone approves its exact words and the note is live."
        actions={
          <Button size="sm" onClick={() => setMaking(true)} disabled={!data}>
            New edition
          </Button>
        }
      />
      {data === undefined ? (
        <ListSkeleton />
      ) : (
        <div className="grid gap-5">
          <Sending data={data} />
          {GROUPS.map((group) => (
            <EditionList key={group.id} label={group.label} empty={group.empty} rows={data.editions.filter((row) => inGroup(row, group))} />
          ))}
          <Modal open={making} onClose={() => setMaking(false)} title="New edition" description="Pick from what is already public, or start empty and write a note for the next release.">
            <NewEdition published={data.published} />
          </Modal>
        </div>
      )}
    </>
  );
}

/** Whether update emails can go, and the stop for all of them. */
export function Sending({ data }: { data: Overview }) {
  const pauseAll = useMutation(api.releases.pauseAll);
  const resumeAll = useMutation(api.releases.resumeAll);
  const { run, busy, error } = useRun();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const { sending } = data;
  return (
    <Panel
      flush
      title="Sending"
      action={
        sending.paused ? (
          data.can.approve ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => resumeAll({}))}>
              Lift the pause
            </Button>
          ) : null
        ) : (
          <Button size="xs" variant="ghost" className="text-destructive-foreground" onClick={() => setAsking(true)}>
            <PauseCircleIcon className="size-3.5" aria-hidden /> Pause every update email
          </Button>
        )
      }
    >
      <div className="p-4 text-sm sm:p-5">
        <div className="grid content-start gap-1.5" role={sending.paused ? "alert" : undefined}>
          <Badge variant={sending.paused ? "warning" : sending.open ? "success" : "outline"} className="justify-self-start">
            {sending.paused ? "Paused" : sending.open ? "On" : "Off"}
          </Badge>
          <p className="text-muted-foreground">
            {sending.words}
            {sending.paused?.by ? ` Paused by ${sending.paused.by}.` : ""}{" "}
            {!sending.open && !sending.paused ? (
              <Link href="/releases/settings" className="font-medium text-brand-600 underline-offset-4 hover:underline">
                See what is missing
              </Link>
            ) : null}
          </p>
        </div>
      </div>
      {error ? (
        <div className="px-5 pb-4">
          <FormError message={error} />
        </div>
      ) : null}
      <Modal open={asking} onClose={() => setAsking(false)} title="Pause every update email" description="Nothing more goes from here, even part way through an edition, service notices included. Emails already handed to the email service can’t be called back. Selestial’s other account notices are not touched.">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await pauseAll({ reason });
              setReason("");
              setAsking(false);
            });
          }}
        >
          <Field label="Why (shown to everyone here)">
            <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} autoFocus />
          </Field>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="destructive-outline" disabled={busy}>
              Pause now
            </Button>
          </div>
        </form>
      </Modal>
    </Panel>
  );
}

export function EditionList({ label, empty, rows }: { label: string; empty: string; rows: Overview["editions"] }) {
  return (
    <Panel flush title={label}>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => {
            const publication = publicationWords(row.publication);
            return (
              <li key={row.id}>
                <Link href={`/releases/${row.id}`} className="flex items-start gap-3 px-4 py-3.5 hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
                  <span className="grid min-w-0 flex-1 gap-1.5">
                    <span className="text-sm font-medium [overflow-wrap:anywhere] text-strong">{row.name}</span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status} />
                      {row.status !== "draft" && row.status !== "canceled" ? <Badge variant={publication.tone}>{publication.label}</Badge> : null}
                      {row.mode === "publish_only" ? <Badge variant="outline">No email</Badge> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {editionLabel(row)} · {AUDIENCE_LABEL[row.audience]} · {row.notes === 1 ? "1 note" : `${row.notes} notes`}
                      {row.sendWords && row.status !== "canceled" ? ` · ${row.sendWords}` : ""}
                    </span>
                    {row.hold ? <span className="text-xs [overflow-wrap:anywhere] text-warning-foreground">{row.hold}</span> : null}
                  </span>
                  <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function NewEdition({ published }: { published: Overview["published"] }) {
  const create = useMutation(api.releases.create);
  const router = useRouter();
  const { run, busy, error } = useRun();
  const [service, setService] = useState(false);
  const [audience, setAudience] = useState<"product" | "developers">("product");
  const [picked, setPicked] = useState<string[]>([]);
  // Only what may go this way is offered: something to act on, or a major update. The rest is on the updates page.
  const rows = published.filter((row) => row.entry.audience === audience && (service ? row.entry.category === "action_required" : row.entry.major));
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const id = await create({ kind: "announcement", audience, ...(service ? { reach: "affected" as const } : {}), entryIds: picked });
          router.push(`/releases/${id}`);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What it is" hint={service ? "Goes to everyone it affects, whether or not they want news. Only for something they have to act on." : "Goes to people who turned on Product news."}>
          <select
            className={selectClass}
            value={service ? "service" : "major"}
            onChange={(event) => {
              setService(event.target.value === "service");
              setAudience("product");
              setPicked([]);
            }}
          >
            <option value="major">Major update</option>
            <option value="service">Service notice</option>
          </select>
        </Field>
        <Field label="Who it is for">
          <select
            className={selectClass}
            value={audience}
            disabled={service}
            onChange={(event) => {
              setAudience(event.target.value as "product");
              setPicked([]);
            }}
          >
            {(["product", "developers"] as const).map((id) => (
              <option key={id} value={id}>
                {AUDIENCE_LABEL[id]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium text-strong">Published notes to include</legend>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing published can go this way yet. Start empty to write a note for the next release.</p> : null}
        <div className="grid max-h-72 gap-1 overflow-y-auto">
          {rows.map(({ entry }) => (
            <CheckboxRow key={entry.id} checked={picked.includes(entry.id)} onCheckedChange={(on) => setPicked((before) => (on ? [...before, entry.id] : before.filter((id) => id !== entry.id)))} title={entry.title} description={entry.date} />
          ))}
        </div>
      </fieldset>
      <FormError message={error} />
      <Button type="submit" size="sm" className="justify-self-end" disabled={busy}>
        {picked.length ? "Start with these" : "Start empty"}
      </Button>
    </form>
  );
}
