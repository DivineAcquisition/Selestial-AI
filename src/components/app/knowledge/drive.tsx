"use client";

import { messageOf } from "@/lib/app/request-error";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Notice, Section, ToneBadge } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { pickerConfig, pickFromDrive } from "@/lib/app/google-picker";
import { KNOWLEDGE_ROOT } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";


export const DRIVE_SETTINGS = "/app/settings/integrations?tool=drive";

/**
 * Google Drive as a source: connect (the Owner, in Settings), pick files in Google's chooser (the Owner: the
 * drive.file permission only covers what is picked), then read, review and approve. Sync now reads again;
 * unchanged files are skipped.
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

  if (!data.connected) {
    if (compact) return null;
    return (
      <Notice tone={data.status === "expired" ? "warning" : "info"}>
        {data.status === "expired" ? "Google Drive needs to be reconnected. " : "Google Drive isn't connected. "}
        {data.canChoose ? (
          <Link href={DRIVE_SETTINGS} className="font-medium underline">
            {data.status === "expired" ? "Reconnect it in Settings › Integrations" : "Connect it in Settings › Integrations"}
          </Link>
        ) : (
          "The Owner connects it in Settings › Integrations."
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
      title="Google Drive"
      aside={
        data.choices.length ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(async () => { const r = await sync({ companyId }); setNote(r.queued ? "Syncing now. Unchanged files are skipped." : "A sync is already under way."); })}>
            Sync now
          </Button>
        ) : null
      }
    >
      <p className="text-muted-foreground">
        Connected as {data.email}. Selestial reads only what is picked in Google&apos;s chooser. Changes become new versions for review; approved words keep working until you approve them. If a file is deleted or unshared, Selestial stops using it and deletes what it read.
      </p>
      {data.choices.length ? (
        <ul className="grid gap-1.5">
          {data.choices.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium text-strong">
                  {c.folder ? "Folder: " : ""}
                  {c.label}
                </span>
                <span className="block text-xs text-muted-foreground">{c.reading ? "Being read…" : (c.note ?? `${c.files} file${c.files === 1 ? "" : "s"}`)}</span>
              </span>
              {c.access === "lost" ? <ToneBadge tone="error">Can&apos;t be reached</ToneBadge> : c.reading ? <ToneBadge tone="info">Reading</ToneBadge> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nothing picked yet.</p>
      )}
      {data.canChoose ? (
        picker ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={pick}>
              Pick from Google Drive
            </Button>
            <Link href={DRIVE_SETTINGS} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Manage in Settings
            </Link>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Google&apos;s file chooser is still being set up by Selestial&apos;s team. Google only lets Selestial read files picked in its own chooser.</p>
        )
      ) : (
        <p className="text-xs text-muted-foreground">The Owner picks Drive files. You can sync, review and approve what is read.</p>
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


