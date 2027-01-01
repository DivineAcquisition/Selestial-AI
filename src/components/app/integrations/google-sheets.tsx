"use client";

/**
 * Settings › Connected apps › Google Sheets: import business records from a spreadsheet the Owner chooses.
 *
 * Connect Google Sheets → Choose spreadsheet → Choose worksheet → Preview rows → Map fields → Confirm import.
 * The last three are the same review, duplicate checks and held import as an uploaded file (Company › Move to
 * Selestial), so a worksheet and a CSV are treated alike. Each import is one time and reviewed, and nothing is
 * written to the sheet. The server is convex/googleSheets.ts.
 *
 * A chosen spreadsheet can also be sent to Company Knowledge (KnowledgeBlock): there it is read every day into
 * reference entries agents look rows up in, reviewed like any Drive file unless the Owner trusts it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ConfirmGoogle } from "@/components/app/integrations/confirm-google";
import { googleResultWords, useConnectGoogle } from "@/components/app/integrations/google-tool";
import { MigrationProvider } from "@/components/app/migration/context";
import { ImportStep } from "@/components/app/migration/step-import";
import { OrganizeStep } from "@/components/app/migration/step-organize";
import { ReviewStep } from "@/components/app/migration/step-review";
import { PageHeader, Panel } from "@/components/app/shell";
import { BookOpen, ChevronDown, Info, Loader2, RefreshCw, TableIcon as Table, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { pickerConfig, pickFromDrive } from "@/lib/app/google-picker";
import { sourcePath } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Status = NonNullable<ReturnType<typeof useQuery<typeof api.googleSheets.status>>>;
type Source = Status["sources"][number];

const STATE_WORDS: Record<Status["state"], { label: string; variant: "success" | "warning" | "destructive" | "outline" }> = {
  not_connected: { label: "Not connected", variant: "outline" },
  connected: { label: "Connected", variant: "success" },
  reconnect_required: { label: "Reconnect required", variant: "destructive" },
  access_removed: { label: "Access removed", variant: "warning" },
  disconnected: { label: "Disconnected", variant: "outline" },
};

const FILE_WORDS: Record<string, string> = { reading: "Reading", ready: "Added to your import", failed: "Couldn't be read", removed: "Removed" };

const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function GoogleSheetsScreen() {
  const { companyId } = useCompany();
  const status = useQuery(api.googleSheets.status, { companyId });
  const params = useSearchParams();
  const result = params.get("result");
  const pending = params.get("pending");

  return (
    <div className="grid gap-5">
      <PageHeader title="Google Sheets" lead="Import business records from a spreadsheet you choose, or send it to Company Knowledge so agents can look up its rows. Imports are one time and reviewed before anything is created; Selestial never writes to your sheet." crumbs={[{ label: "Settings", href: "/app/settings" }, { label: "Connected apps", href: "/app/settings/connected-apps" }, { label: "Google Sheets" }]} />
      {result === "confirm" && pending ? (
        <ConfirmGoogle token={pending} describe={googleResultWords} />
      ) : result ? (
        <p role="status" className="rounded-xl border border-border bg-muted px-3 py-2 text-sm text-strong">
          {googleResultWords(result)}
        </p>
      ) : null}
      {!status ? <Skeleton className="h-64 rounded-2xl" /> : <Body status={status} companyId={companyId} />}
    </div>
  );
}

function Body({ status, companyId }: { status: Status; companyId: Id<"companies"> }) {
  if (!status.available)
    return (
      <Panel flush title="Not available yet">
        <p className="p-4 text-sm text-muted-foreground sm:p-5">Selestial&apos;s team is finishing Google setup for your account. You can still upload a CSV exported from your sheet in Settings › Import & Migration.</p>
      </Panel>
    );
  const connected = status.state === "connected" || status.state === "access_removed";
  return (
    <>
      <Connection status={status} />
      {connected && status.canImport ? <Choose status={status} companyId={companyId} /> : null}
      {connected && !status.canImport ? <p className="text-sm text-muted-foreground">Your Owner or a Manager imports from Google Sheets.</p> : null}
      {status.imports.length && status.canImport ? <Imports status={status} /> : null}
      {status.imports.some((f) => f.status === "ready") && status.canImport ? <ReviewAndImport companyId={companyId} /> : null}
    </>
  );
}

/** The connection, in one of its states, with the step that fixes it. */
function Connection({ status }: { status: Status }) {
  const { companyId } = useCompany();
  const { busy: connecting, error: connectError, connect } = useConnectGoogle("sheets");
  const disconnect = useMutation(api.google.disconnect);
  const { busy, error, run } = useRun();
  const [confirming, setConfirming] = useState(false);
  const words = STATE_WORDS[status.state];
  const owner = status.canConnect;

  const explain: Record<Status["state"], string> = {
    not_connected: "Connect the Google account that owns the spreadsheet. Google asks only for the files you choose: Selestial can't see the rest of your Drive.",
    connected: "Choose a spreadsheet below. Selestial can open only the spreadsheets you pick.",
    reconnect_required: "Google ended Selestial's access to this account, or not everything was allowed. Reconnect to keep importing. What you already imported stays.",
    access_removed: "A spreadsheet you chose was deleted, moved to the trash or unshared. Choose it again in Google's chooser to give access back, or remove it.",
    disconnected: "Google Sheets was disconnected. Records you imported stay in Selestial with their import history. Connect again to import more.",
  };

  return (
    <Panel flush title="Connection" action={<Badge variant={words.variant}>{words.label}</Badge>}>
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        {status.account ? (
          <p className="flex flex-wrap items-center gap-2 text-strong">
            <IntegrationMark id="google-sheets" size="sm" />
            <span className="font-medium">{status.account.email}</span> <span className="text-muted-foreground">· connected {new Date(status.account.connectedAt).toLocaleDateString()}</span>
          </p>
        ) : null}
        <p className="text-muted-foreground">{explain[status.state]}</p>
        {status.account?.problem ? <p className="text-xs text-muted-foreground">{status.account.problem}</p> : null}
        {owner ? (
          <div className="flex flex-wrap gap-2">
            {status.state === "not_connected" || status.state === "disconnected" ? (
              <Button variant="primary" disabled={connecting} onClick={() => connect()}>
                <IntegrationMark id="google-sheets" size="xs" /> Connect Google Sheets
              </Button>
            ) : null}
            {status.state === "reconnect_required" ? (
              <Button variant="primary" disabled={connecting} onClick={() => connect()}>
                <IntegrationMark id="google-sheets" size="xs" /> Reconnect Google Sheets
              </Button>
            ) : null}
            {status.account ? (
              <>
                <Button variant="outline" size="sm" disabled={connecting} onClick={() => connect(true)}>
                  Use a different Google account
                </Button>
                {confirming ? (
                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => void run(async () => { await disconnect({ companyId, feature: "sheets" }); setConfirming(false); })}>
                    Disconnect now: imported records stay
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                    Disconnect
                  </Button>
                )}
              </>
            ) : null}
          </div>
        ) : status.state !== "connected" ? (
          <p className="text-xs text-muted-foreground">Only the Owner connects Google Sheets.</p>
        ) : null}
        <FormError message={error ?? connectError} />
      </div>
    </Panel>
  );
}

/** Choose spreadsheet → choose worksheet → preview rows → add it to the import. */
function Choose({ status, companyId }: { status: Status; companyId: Id<"companies"> }) {
  const choose = useMutation(api.googleSheets.choose);
  const { busy, error, run } = useRun();
  const picker = pickerConfig();
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = status.sources.find((s) => s.id === openId) ?? status.sources[0] ?? null;

  const pick = () =>
    void run(async () => {
      const [file] = await pickFromDrive({ folders: false, spreadsheets: true, loginHint: status.account?.email });
      if (!file) return;
      const id = await choose({ companyId, spreadsheetId: file.id, name: file.name });
      setOpenId(id);
    });

  return (
    <Panel
      title="Choose a spreadsheet"
      action={
        status.canConnect ? (
          <Button variant={status.sources.length ? "outline" : "primary"} size="sm" disabled={busy || !picker} onClick={pick}>
            <Table aria-hidden />
            {status.sources.length ? "Choose another spreadsheet" : "Choose spreadsheet"}
          </Button>
        ) : null
      }
    >
      <div className="grid gap-4 p-4 sm:p-5">
        {!picker ? <p className="text-sm text-muted-foreground">Google&apos;s file chooser is still being set up by Selestial&apos;s team.</p> : null}
        {!status.sources.length ? (
          <p className="text-sm text-muted-foreground">{status.canConnect ? "Pick the spreadsheet in Google's chooser. Choosing it gives Selestial access to that one file; you choose the worksheet next." : "Your Owner chooses the spreadsheets Selestial may open."}</p>
        ) : null}
        {status.sources.length > 1 ? (
          <Select aria-label="Spreadsheet" value={shown?.id ?? null} onValueChange={(id) => id && setOpenId(id)} options={status.sources.map((s) => ({ value: s.id as string, label: s.name }))} />
        ) : null}
        {shown ? <SourceCard key={shown.id} source={shown} companyId={companyId} owner={status.canConnect} onChooseAgain={pick} /> : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function SourceCard({ source, companyId, owner, onChooseAgain }: { source: Source; companyId: Id<"companies">; owner: boolean; onChooseAgain: () => void }) {
  const select = useMutation(api.googleSheets.selectWorksheet);
  const refresh = useMutation(api.googleSheets.refresh);
  const forget = useMutation(api.googleSheets.forget);
  const stage = useMutation(api.googleSheets.stage);
  const { busy, error, run } = useRun();
  const worksheet = source.worksheets.find((w) => w.sheetId === source.sheetId) ?? null;

  return (
    <div className="grid gap-4 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Table className="size-4 text-brand-300" aria-hidden />
        <p className="font-medium text-strong">{source.name}</p>
        {source.status === "checking" ? (
          <Badge variant="outline">
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            Checking
          </Badge>
        ) : source.status === "access_removed" ? (
          <Badge variant="warning">Access removed</Badge>
        ) : source.status === "failed" ? (
          <Badge variant="destructive">Can&apos;t open</Badge>
        ) : (
          <Badge variant="success">File access granted</Badge>
        )}
        <span className="ml-auto flex gap-1.5">
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => refresh({ companyId, sourceId: source.id }))}>
            <RefreshCw aria-hidden />
            Refresh
          </Button>
          {owner ? (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => forget({ companyId, sourceId: source.id }))}>
              Remove
            </Button>
          ) : null}
        </span>
      </div>

      {source.problem ? (
        <p className="flex gap-2 rounded-lg bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-brand-300" aria-hidden />
          <span>
            {source.problem}
            {source.status === "access_removed" && owner ? (
              <>
                {" "}
                <button type="button" className="font-medium text-brand-300 underline-offset-2 hover:underline" onClick={onChooseAgain}>
                  Choose it again
                </button>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      {source.status === "ready" ? (
        <div className="grid gap-1 text-sm">
          <span className="font-medium text-strong">Worksheet to import</span>
          <span className="text-xs text-muted-foreground">Access covers the whole spreadsheet; only the worksheet you choose is read.</span>
          <Select
            aria-label="Worksheet to import"
            placeholder="Choose a worksheet…"
            value={source.sheetId === null ? null : String(source.sheetId)}
            disabled={busy}
            onValueChange={(id) => id && void run(() => select({ companyId, sourceId: source.id, sheetId: Number(id) }))}
            options={source.worksheets.map((w) => ({ value: String(w.sheetId), label: w.title, description: `${Math.max(0, w.rows - 1).toLocaleString()} rows at most` }))}
          />
        </div>
      ) : null}

      {source.status === "ready" || source.knowledge ? <KnowledgeBlock source={source} companyId={companyId} owner={owner} /> : null}

      {worksheet && source.status === "ready" ? (
        source.previewing ? (
          <Skeleton className="h-40 rounded-lg" />
        ) : source.preview ? (
          <div className="grid gap-3">
            <Preview preview={source.preview} title={worksheet.title} />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" disabled={busy || source.staging !== null} onClick={() => void run(() => stage({ companyId, sourceId: source.id, sheetId: worksheet.sheetId }))}>
                {source.staging ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
                {source.staging ? "Reading the worksheet…" : "Review this worksheet"}
              </Button>
              <p className="text-xs text-muted-foreground">Reads every row once. Nothing is created until you confirm the import below.</p>
            </div>
          </div>
        ) : null
      ) : null}
      <FormError message={error} />
    </div>
  );
}

const KNOWLEDGE_WORDS: Record<string, string> = {
  processing: "Being read",
  ready: "Read",
  awaiting_confirmation: "Waiting for a go-ahead",
  deleted: "Deleted in Google",
  access_lost: "Can't be opened",
  disconnected: "Disconnected",
  failed: "Couldn't be read",
  temporary_error: "Will try again",
};

/**
 * The same spreadsheet as Company Knowledge: every worksheet read into reference entries agents can look rows up in
 * (prices, service areas, staff, checklists), read again every day. Trusted, changes go live without review.
 */
function KnowledgeBlock({ source, companyId, owner }: { source: Source; companyId: Id<"companies">; owner: boolean }) {
  const send = useMutation(api.googleSheets.useAsKnowledge);
  const trust = useMutation(api.knowledgeDrive.setTrusted);
  const stop = useMutation(api.google.removeResource);
  const { busy, error, run } = useRun();
  const [trusted, setTrusted] = useState(false);
  const k = source.knowledge;
  return (
    <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <BookOpen className="size-4 text-brand-300" aria-hidden />
        <span className="font-medium text-strong">Company Knowledge</span>
        {k ? (
          <>
            <Badge variant={k.access === "lost" ? "warning" : k.status === "ready" ? "success" : "outline"}>{k.access === "unverified" ? "Checking" : k.access === "lost" ? "Can't be reached" : k.status ? (KNOWLEDGE_WORDS[k.status] ?? k.status) : "Being read"}</Badge>
            {k.trusted ? <Badge variant="success">Used without review</Badge> : null}
          </>
        ) : null}
      </div>
      {k ? (
        <>
          <p className="text-xs text-muted-foreground">
            Every worksheet is read into reference entries agents can look rows up in, and read again every day.{" "}
            {k.trusted ? "Changes go live for agents as soon as they are read." : "Changes wait in Needs review; approved rows keep working until you approve the new ones."}
            {k.syncedAt ? ` Last read ${when(k.syncedAt)}.` : ""}
            {k.note && k.access === "lost" ? ` ${k.note}` : ""}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {k.sourceId ? (
              <Link className={buttonVariants({ size: "xs", variant: "secondary" })} href={sourcePath(k.sourceId)}>
                Open in Company Knowledge
              </Link>
            ) : null}
            {owner ? (
              <>
                <Button size="xs" variant="ghost" disabled={busy || k.access === "lost"} onClick={() => void run(() => trust({ companyId, resourceId: k.resourceId, trusted: !k.trusted }))}>
                  {k.trusted ? "Review changes again" : "Use without review"}
                </Button>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => stop({ companyId, resourceId: k.resourceId }))}>
                  Stop using as knowledge
                </Button>
              </>
            ) : null}
          </div>
        </>
      ) : owner ? (
        <>
          <p className="text-xs text-muted-foreground">Let agents look up rows from this spreadsheet while they work: price lists, service areas, staff rosters, checklists. Every worksheet is read; each agent sees it only if its entries allow that agent.</p>
          <label className="flex items-start gap-2 text-xs text-strong">
            <input type="checkbox" className="mt-0.5" checked={trusted} disabled={busy} onChange={(e) => setTrusted(e.target.checked)} />
            <span>Use without review: what is read, now and when the sheet changes, is approved in your name. Leave it off to approve each change in Needs review.</span>
          </label>
          <div>
            <Button size="xs" variant="secondary" disabled={busy} onClick={() => void run(() => send({ companyId, sourceId: source.id, trusted }))}>
              Use as knowledge
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">The Owner can send this spreadsheet to Company Knowledge, so agents can look rows up in it.</p>
      )}
      <FormError message={error} />
    </div>
  );
}

function Preview({ preview, title }: { preview: NonNullable<Source["preview"]>; title: string }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-xs text-muted-foreground">
        First {preview.rows.length} of about {preview.rowCount.toLocaleString()} rows in “{title}”, as Google shows them. Read {when(preview.fetchedAt)}.
      </p>
      <div className="max-h-72 overflow-auto rounded-lg border border-border">
        <table className="w-full min-w-max text-left text-xs">
          <caption className="sr-only">Preview of the worksheet {title}</caption>
          <thead className="sticky top-0 bg-muted text-strong">
            <tr>
              {preview.header.map((name, i) => (
                <th key={i} scope="col" className="px-2.5 py-1.5 font-medium">
                  {name || <span className="text-muted-foreground">(no name)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {preview.rows.map((row, r) => (
              <tr key={r}>
                {preview.header.map((_, c) => (
                  <td key={c} className="max-w-56 truncate px-2.5 py-1.5 text-muted-foreground">
                    {row[c] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The import history: every worksheet added, newest first. */
function Imports({ status }: { status: Status }) {
  return (
    <Panel title="Import history">
      <ul className="divide-y divide-border">
        {status.imports.map((f) => (
          <li key={f.fileId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm sm:px-5">
            <span className="min-w-0 flex-1">
              <span className="font-medium text-strong">{f.spreadsheetName}</span> <span className="text-muted-foreground">› {f.sheetTitle}</span>
              <span className="block text-xs text-muted-foreground">
                Added {when(f.createdAt)}
                {f.status === "ready" ? ` · ${f.rowCount.toLocaleString()} rows` : ""}
                {f.problem ? ` · ${f.problem}` : ""}
              </span>
            </span>
            <Badge variant={f.status === "ready" ? "success" : f.status === "failed" ? "destructive" : "outline"}>{FILE_WORDS[f.status] ?? f.status}</Badge>
          </li>
        ))}
      </ul>
      <p className="flex gap-1.5 border-t border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Worksheets join the same import as uploaded files. Everything is also in{" "}
        <Link className="font-medium text-brand-300 underline-offset-2 hover:underline" href="/app/migration?step=files">
          Settings › Import & Migration
        </Link>
        .
      </p>
    </Panel>
  );
}

/** Duplicates and what will be created or updated first; the column mapping folded away; then the confirm. */
function ReviewAndImport({ companyId }: { companyId: Id<"companies"> }) {
  const view = useQuery(api.migration.view, { companyId });
  const router = useRouter();
  if (!view) return <Skeleton className="h-64 rounded-2xl" />;
  const leave = (step: string) => router.push(`/app/migration?step=${step}`);
  return (
    <MigrationProvider view={view} companyId={companyId} initialStep="review" leave={leave}>
      <Panel flush title="Review and import">
        <div className="grid gap-6 p-4 sm:p-5">
          <details className="group rounded-xl border border-border [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
              Map fields
              <span className="text-xs font-normal text-muted-foreground">Selestial matched your columns. Open to check or change them.</span>
              <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
            </summary>
            <div className="border-t border-border p-4">
              <OrganizeStep />
            </div>
          </details>
          <ReviewStep />
          <ImportStep />
        </div>
      </Panel>
    </MigrationProvider>
  );
}
