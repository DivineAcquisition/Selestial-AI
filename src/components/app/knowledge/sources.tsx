"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useNow } from "@/components/app/use-now";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { DriveSources } from "@/components/app/knowledge/drive-sources";
import { Notice, Section, ToneBadge } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/app/agentic";
import { entryPath, KNOWLEDGE_ROOT, sizeWords, SOURCE_TONE, sourcePath, teachPath, when, whenTime } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";

const KIND_WORDS: Record<string, string> = { upload: "Upload", drive: "Google Drive", web: "Web page", call: "Call" };

/** Sources: uploads, pasted text, Drive files and web pages, with what was read from each. Owners and Managers only. */
export function KnowledgeSources() {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.knowledgeSources.list, { companyId });
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  if (!data.canManage) return <EmptyState title="Sources are for Owners and Managers" detail="You can read approved knowledge in All knowledge and write drafts." />;
  return (
    <div className="grid gap-5">
      <DriveSources />
      {data.sources.length === 0 ? (
        <EmptyState art="knowledge" title="No sources yet" action={
                          <Link href={teachPath("upload")} className={buttonVariants({ variant: "primary", size: "sm" })}>
                            Upload a file
                          </Link>
                        } detail="Upload a handbook, a price sheet or a checklist, paste text, or connect Google Drive. Selestial reads it and drafts entries for you to approve." />
      ) : (
        <section className="rounded-2xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {data.sources.map((s) => (
              <li key={s.id}>
                <Link href={sourcePath(s.id)} className="group flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/60 sm:px-5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-strong group-hover:text-brand-600">{s.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[KIND_WORDS[s.kind], s.method, sizeWords(s.size), `${s.entries} entr${s.entries === 1 ? "y" : "ies"}`, s.syncedAt ? `read ${when(s.syncedAt, timezone)}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ToneBadge tone={SOURCE_TONE[s.status] ?? "neutral"}>{s.statusLabel}</ToneBadge>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** One source: its state, what was read and what was left out, the go-ahead for AI reading, and drafting. */
export function KnowledgeSource({ sourceId }: { sourceId: string }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const source = useQuery(api.knowledgeSources.source, { companyId, sourceId });
  // A signed address that expires: asked for again as the clock moves, so the link shown always opens.
  const now = useNow();
  const original = useQuery(api.knowledgeSources.originalUrl, source?.hasOriginal && now ? { companyId, sourceId, asOf: now } : "skip");
  const confirmReading = useMutation(api.knowledgeSources.confirmReading);
  const draft = useMutation(api.knowledgeSources.draft);
  const retry = useMutation(api.knowledgeSources.retry);
  const remove = useMutation(api.knowledgeSources.remove);
  const readAgain = useMutation(api.knowledgeWeb.readAgain);
  const confirm = useConfirm();
  const { busy, error, run, setError } = useRun();
  if (source === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  const x = source.extraction;
  const charged = async (work: () => Promise<{ ok: boolean; message?: string }>) => {
    await run(async () => {
      const done = await work();
      if (!done.ok) setError(done.message ?? "That didn't go through. Nothing was charged.");
    });
  };

  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <Link href={`${KNOWLEDGE_ROOT}/sources`} className="text-sm font-medium text-brand-600 hover:underline">
          ← Sources
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-xl tracking-tight text-strong">{source.label}</h2>
          <ToneBadge tone={SOURCE_TONE[source.status] ?? "neutral"}>{source.statusLabel}</ToneBadge>
        </div>
        <p className="text-sm text-muted-foreground">{[KIND_WORDS[source.kind], source.method, sizeWords(source.size), `Added ${when(source.createdAt, timezone)}`].filter(Boolean).join(" · ")}</p>
      </div>
      {source.statusNote ? <Notice tone={source.status === "ready" ? "info" : "warning"}>{source.statusNote}</Notice> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid content-start gap-4">
          {source.status === "awaiting_confirmation" && x?.credits ? (
            <section className="grid gap-3 rounded-2xl border border-brand-500/30 bg-brand-950/40 px-4 py-4 sm:px-5">
              <p className="text-sm font-semibold text-strong">{x.method === "transcript" ? "This recording has to be transcribed" : "This file has to be read by AI"}</p>
              <p className="text-sm text-strong">
                {x.method === "transcript"
                  ? `${x.seconds ? `About ${Math.max(1, Math.round(x.seconds / 60))} minutes` : "Its length couldn't be read, so up to 3 hours are held"}: ${x.credits} credit${x.credits === 1 ? "" : "s"} (1 per started 10 minutes). You are charged for its real length, never more than this. If transcribing fails, nothing is charged.`
                  : `${x.pages ? `${x.pages} page${x.pages === 1 ? "" : "s"}` : "The page count couldn't be read, so up to 100 pages are held"}: ${x.credits} credit${x.credits === 1 ? "" : "s"} (1 per 10 pages). If it has fewer pages, you are charged for what was read. If reading fails, nothing is charged.`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => charged(() => confirmReading({ companyId, sourceId }))}>
                  {x.method === "transcript" ? "Transcribe it" : "Read it"} for {x.credits} credit{x.credits === 1 ? "" : "s"}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm.ask({ title: "Remove this file?", body: "The file is deleted and nothing is charged.", confirmLabel: "Remove file", tone: "danger", action: async () => { await remove({ companyId, sourceId }); router.push(`${KNOWLEDGE_ROOT}/sources`); } })}>
                  Don&apos;t read it
                </Button>
              </div>
            </section>
          ) : null}

          {source.status === "processing" || source.status === "queued" ? <Notice>Selestial is reading this. It usually takes under a minute; this page updates on its own.</Notice> : null}

          {(source.status === "failed" || source.status === "temporary_error") && source.hasOriginal ? (
            <div>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => retry({ companyId, sourceId }))}>
                Try reading it again
              </Button>
            </div>
          ) : null}

          {source.kind === "web" && source.status !== "queued" && source.status !== "processing" ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => readAgain({ companyId, sourceId }))}>
                Read the page again
              </Button>
              <span className="text-xs text-muted-foreground">Free. If the page changed, approved entries keep their words until you approve new versions.</span>
            </div>
          ) : null}

          {source.status === "ready" && x ? (
            <section className="grid gap-3 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5">
              <p className="text-sm font-semibold text-strong">{x.drafted ? "Drafts made from this source" : x.drafting ? "Selestial is drafting entries…" : "Turn what was read into entries"}</p>
              {x.draftError ? <Notice tone="warning">{x.draftError}</Notice> : null}
              {!x.drafted && !x.drafting ? (
                <>
                  <p className="text-sm text-muted-foreground">Selestial can organize it into separate entries, put each in a collection, note what is missing and flag guarantees, pay, legal and safety wording. Or split it at its headings yourself.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} onClick={() => charged(() => draft({ companyId, sourceId, how: "selestial" }))}>
                      Draft with Selestial · 1 credit
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => charged(() => draft({ companyId, sourceId, how: "plain" }))}>
                      Split by headings · free
                    </Button>
                  </div>
                </>
              ) : null}
              {source.entries.length ? (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {source.entries.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <Link href={entryPath(e.id)} className="truncate font-medium text-brand-600 hover:underline">
                        {e.title}
                      </Link>
                      <span className="text-xs text-muted-foreground">{e.held ? "Paused" : e.status === "approved" ? "Approved" : e.status === "in_review" ? "In review" : e.status === "archived" ? "Archived" : "Draft"}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
          <FormError message={error} />

          {source.text ? (
            <section className="rounded-2xl border border-border bg-card">
              <header className="border-b border-border px-4 py-3 sm:px-5">
                <h3 className="font-heading text-sm tracking-tight text-strong">What Selestial read</h3>
                <p className="text-xs text-muted-foreground">Only Owners and Managers see this. Agents use only approved entries, never this text.</p>
              </header>
              <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12px] leading-relaxed text-strong sm:px-5">{source.text}</pre>
              {source.textCut ? <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground sm:px-5">Showing the first part. The rest was read too.</p> : null}
            </section>
          ) : null}
        </div>

        <div className="grid content-start gap-4">
          {x ? (
            <Section title="How it was read">
              <p className="text-strong">{source.method}</p>
              {x.pages ? <p className="text-muted-foreground">{x.pages} page{x.pages === 1 ? "" : "s"}</p> : null}
              {x.byModel ? <p className="text-muted-foreground">Read by AI{x.uncertain ? "; some words were unclear and are marked in the drafts" : ""}.</p> : <p className="text-muted-foreground">Read directly from the file, word for word.</p>}
              {x.warnings.length ? (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {x.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              ) : null}
            </Section>
          ) : null}
          <Section title="The original">
            {source.hasOriginal ? (
              original ? (
                <a href={original} target="_blank" rel="noreferrer noopener" className="font-medium text-brand-600 hover:underline">
                  Open the file
                </a>
              ) : (
                <p className="text-muted-foreground">Kept. It can be opened once its file check has finished.</p>
              )
            ) : source.driveLink ? (
              <a href={source.driveLink} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 font-medium text-brand-600 hover:underline">
                <IntegrationMark id="google-drive" size="xs" /> Open in Google Drive
              </a>
            ) : source.url ? (
              <a href={source.url} target="_blank" rel="noreferrer noopener" className="font-medium text-brand-600 hover:underline">
                Open the page
              </a>
            ) : (
              <p className="text-muted-foreground">Not kept. Selestial keeps only the words it read.</p>
            )}
            {source.syncedAt ? <p className="text-xs text-muted-foreground">Last read {whenTime(source.syncedAt, timezone)}</p> : null}
          </Section>
          <Section title="Remove">
            <p className="text-muted-foreground">Removing deletes the file and what was read. Drafts from it are archived; approved entries are paused until you keep or archive them.</p>
            <Button
              size="sm"
              variant="ghost"
              className="justify-self-start"
              disabled={busy}
              onClick={() =>
                confirm.ask({
                  title: "Remove this source?",
                  body: "The file and the words read from it are deleted now. Draft entries from it are archived. Approved entries stop being used until you keep or archive them in Needs review.",
                  confirmLabel: "Remove source",
                  tone: "danger",
                  action: async () => {
                    await remove({ companyId, sourceId });
                    router.push(`${KNOWLEDGE_ROOT}/sources`);
                  },
                })
              }
            >
              Remove source
            </Button>
          </Section>
        </div>
      </div>
      {confirm.element}
    </div>
  );
}
