"use client";

import { messageOf } from "@/lib/app/request-error";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Notice, Section, ToneBadge } from "@/components/app/knowledge/shared";
import { ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { pickerConfig, pickFromDrive } from "@/lib/app/google-picker";
import { KNOWLEDGE_ROOT } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";


export const DRIVE_SETTINGS = "/app/settings/connected-apps?tool=drive";
export const SHEETS_SETTINGS = "/app/settings/connected-apps/google-sheets";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.knowledgeDrive.overview>>>;
type Choice = Overview["choices"][number];

/**
 * Google Drive and Sheets as sources: connect (the Owner, in Settings), pick files in Google's chooser (the Owner: the
 * drive.file permission only covers what is picked) or send a spreadsheet from Google Sheets, then read, review and
 * approve. Sync now reads again; unchanged files are skipped. An Owner may trust a choice, so its changes go live
 * without review.
 */
export function DrivePanel({ compact = false }: { compact?: boolean }) {
  const { companyId } = useCompany();
  const data = useQuery(api.knowledgeDrive.overview, { companyId });
  const sync = useMutation(api.knowledgeDrive.syncNow);
  const add = useMutation(api.google.addResource);
  const { busy, error, run, setError } = useRun();
  const [note, setNote] = useState<string | null>(null);
  if (data === undefined) return <Skeleton className="h-32 rounded-2xl" />;
  if (data === null) return null;

  if (!data.connected && !data.sheetsConnected && !data.choices.length) {
    if (compact) return null;
    return (
      <Notice tone={data.status === "expired" ? "warning" : "info"}>
        {data.status === "expired" ? "Google Drive needs to be reconnected. " : "Google Drive isn't connected. "}
        {data.canChoose ? (
          <Link href={DRIVE_SETTINGS} className="font-medium underline">
            {data.status === "expired" ? "Reconnect it in Settings › Connected apps" : "Connect it in Settings › Connected apps"}
          </Link>
        ) : (
          "The Owner connects it in Settings › Connected apps."
        )}
      </Notice>
    );
  }

  const picker = pickerConfig() !== null;
  const pick = () =>
    void pickFromDrive({ folders: true, loginHint: data.email ?? undefined })
      .then((items) =>
        run(async () => {
          for (const item of items) await add({ companyId, kind: "drive_source", externalId: item.id, label: item.name, detail: item.mimeType });
          if (items.length) setNote(`Reading ${items.length} choice${items.length === 1 ? "" : "s"} now. Drafts appear under Sources when they are read.`);
        }),
      )
      .catch((caught: unknown) => setError(messageOf(caught)));

  return (
    <Section
      title={data.connected ? "Google Drive and Sheets" : "Google Sheets"}
      aside={
        data.choices.length ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(async () => { const r = await sync({ companyId }); setNote(r.queued ? "Syncing now. Unchanged files are skipped." : "A sync is already under way."); })}>
            Sync now
          </Button>
        ) : null
      }
    >
      <p className="text-muted-foreground">
        {data.connected ? `Drive is connected as ${data.email}. ` : ""}Selestial reads only what is picked in Google&apos;s chooser or sent from Google Sheets, and reads it again every day. Changes become new versions for review; approved words keep working until you approve them. Spreadsheets become reference entries whose rows agents can look up. If a file is deleted or unshared, Selestial stops using it and deletes what it read.
      </p>
      {data.choices.length ? (
        <ul className="grid gap-1.5">
          {data.choices.map((c) => (
            <ChoiceRow key={c.id} choice={c} canTrust={data.canTrust} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nothing picked yet.</p>
      )}
      {data.canChoose ? (
        <div className="flex flex-wrap gap-2">
          {data.connected && picker ? (
            <Button size="sm" disabled={busy} onClick={pick}>
              <IntegrationMark id="google-drive" size="xs" /> Pick from Google Drive
            </Button>
          ) : null}
          {data.connected ? (
            <Link href={DRIVE_SETTINGS} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Manage Drive in Settings
            </Link>
          ) : null}
          {data.sheetsConnected ? (
            <Link href={SHEETS_SETTINGS} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <IntegrationMark id="google-sheets" size="xs" /> Send a spreadsheet from Google Sheets
            </Link>
          ) : null}
          {data.connected && !picker ? <p className="text-xs text-muted-foreground">Google&apos;s file chooser is still being set up by Selestial&apos;s team. Google only lets Selestial read files picked in its own chooser.</p> : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The Owner picks Drive files and spreadsheets. You can sync, review and approve what is read.</p>
      )}
      {note ? (
        <p role="status" className="text-strong">
          {note}
        </p>
      ) : null}
      <FormError message={error} />
    </Section>
  );
}

/** One Drive pick or spreadsheet: what it is, how far reading got, and (for the Owner) whether it is trusted. */
function ChoiceRow({ choice: c, canTrust }: { choice: Choice; canTrust: boolean }) {
  const { companyId } = useCompany();
  const trust = useMutation(api.knowledgeDrive.setTrusted);
  const { busy, error, run } = useRun();
  const kind = c.folder ? "Folder: " : c.spreadsheet ? "Spreadsheet: " : "";
  return (
    <li className="grid gap-1.5 rounded-xl border border-border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate font-medium text-strong">
            {kind}
            {c.label}
          </span>
          <span className="block text-xs text-muted-foreground">
            {c.from === "sheets" ? "From Google Sheets · " : ""}
            {c.reading ? "Being read…" : (c.note ?? `${c.files} file${c.files === 1 ? "" : "s"}`)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          {c.trusted ? (
            <ToneBadge tone="success" icon={ShieldCheck} title={`Trusted by ${c.trustedByName ?? "the Owner"}: what is read from it is approved without review.`}>
              Trusted
            </ToneBadge>
          ) : null}
          {c.access === "lost" ? <ToneBadge tone="error">Can&apos;t be reached</ToneBadge> : c.reading ? <ToneBadge tone="info">Reading</ToneBadge> : null}
          {canTrust && c.access !== "lost" ? (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => trust({ companyId, resourceId: c.id, trusted: !c.trusted }))}>
              {c.trusted ? "Review changes again" : "Use without review"}
            </Button>
          ) : null}
        </span>
      </div>
      {c.trusted ? <p className="text-xs text-muted-foreground">Changes go live for agents as soon as they are read, approved in {c.trustedByName ?? "the Owner"}&apos;s name. Unfinished [FILL IN] text and conflicts still wait for a person.</p> : null}
      <FormError message={error} />
    </li>
  );
}

export function DriveTeach() {
  return (
    <div className="grid max-w-3xl gap-4">
      <DrivePanel />
      <p className="text-sm text-muted-foreground">
        Google Docs keep their headings and lists, and every visible sheet of a Google Sheet is read with its column names, for free. PDFs and images in Drive wait for your go-ahead, like uploads. What was read is listed under{" "}
        <Link href={`${KNOWLEDGE_ROOT}/sources`} className="font-medium text-brand-600 hover:underline">
          Sources
        </Link>
        , where you turn it into draft entries.
      </p>
    </div>
  );
}


