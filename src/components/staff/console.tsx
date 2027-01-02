"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Modal } from "@/components/app/modal";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowLeft, Building2, ExternalLink, Search } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenWorkspaceDialog } from "@/components/staff/operations";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { planName } from "../../../convex/lib/subscriptions/names";
import { Checkbox, Select } from "@/components/ui/selection";
import { Disclosure, EmailInput, NumberField } from "@/components/ui/fields";
import { TextingCasePanel, TextingReadiness } from "@/components/staff/texting-case";
import { CompanyDeletionPanel, TestCompaniesPanel } from "@/components/staff/company-deletion";
import { CollaborationSwitch } from "@/components/staff/collaboration-switch";
import { ObjectivesSwitch } from "@/components/staff/objectives-switch";
import { Detail, EmptyState, FilterTabs, ListSkeleton, Monogram, QueueCard, StatTile, ago } from "@/components/staff/ui";
import { WorkflowResults } from "./workflow-results";

// ── Requests ──────────────────────────────────────────────────────────────────────────────────────

const KIND_LABEL: Record<string, string> = { privacy: "Privacy", vulnerability: "Vulnerability", security_review: "Security review" };
const SUBTYPE_LABEL: Record<string, string> = { access: "See information", correction: "Correct", deletion: "Delete", communication_preferences: "Contact preferences", other: "Other" };
const STATUS_LABEL: Record<string, string> = {
  received: "Received",
  verifying: "Verifying",
  in_progress: "In progress",
  waiting_on_requester: "Waiting on requester",
  routed_to_business: "Routed to business",
  completed: "Completed",
  closed_with_limitation: "Closed with limitation",
  spam: "Spam",
};
const RELATIONSHIP_LABEL: Record<string, string> = {
  cleaning_company_customer: "Company using Selestial",
  customer_of_a_cleaning_company: "Customer of a cleaning company",
  cleaner: "Cleaner",
  applicant: "Applicant",
  other: "Other",
};
const OPEN = new Set(["received", "verifying", "in_progress", "waiting_on_requester", "routed_to_business"]);
const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function statusBadge(status: string) {
  const variant = status === "completed" ? "success" : status === "spam" || status === "closed_with_limitation" ? "outline" : status === "received" ? "warning" : "info";
  return <Badge variant={variant}>{STATUS_LABEL[status] ?? status}</Badge>;
}

type QueueView = "open" | "unassigned" | "overdue" | "closed" | "all";

export function RequestQueue() {
  const [kind, setKind] = useState<"" | "privacy" | "vulnerability" | "security_review">("");
  const [view, setView] = useState<QueueView>("open");
  const [search, setSearch] = useState("");
  const rows = useQuery(api.requests.queue, {});
  const now = useNow();
  const today = now ? new Date(now).toISOString().slice(0, 10) : "";
  const all = rows ?? [];
  const overdue = (row: (typeof all)[number]) => OPEN.has(row.status) && !!row.dueOn && !!today && row.dueOn < today;
  const ofKind = all.filter((row) => !kind || row.kind === kind);
  const inView = (row: (typeof all)[number], which: QueueView) =>
    which === "open" ? OPEN.has(row.status) : which === "unassigned" ? OPEN.has(row.status) && !row.assignedTo : which === "overdue" ? overdue(row) : which === "closed" ? !OPEN.has(row.status) : true;
  const needle = search.trim().toLowerCase();
  const shown = ofKind.filter((row) => inView(row, view)).filter((row) => !needle || `${row.reference} ${row.requester.email} ${row.requester.name ?? ""} ${row.businessName ?? ""}`.toLowerCase().includes(needle));
  const openRows = all.filter((row) => OPEN.has(row.status));
  return (
    <>
      <PageHeader eyebrow="Operate" title="Requests" lead="Privacy requests, vulnerability reports and security questions from the public site. Each one was saved before anyone was told." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open" value={rows ? openRows.length : undefined} tone={openRows.length ? "brand" : "neutral"} hint="Received, verifying, in progress or waiting" />
        <StatTile label="New, not started" value={rows ? openRows.filter((row) => row.status === "received").length : undefined} tone={openRows.some((row) => row.status === "received") ? "warning" : "neutral"} hint="Nobody has moved these yet" />
        <StatTile label="Unassigned" value={rows ? openRows.filter((row) => !row.assignedTo).length : undefined} hint="Open with no owner" />
        <StatTile label="Past due" value={rows ? all.filter(overdue).length : undefined} tone={all.some(overdue) ? "danger" : "neutral"} hint="Past the due date you set" />
      </div>
      <Panel flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <FilterTabs
            label="Which requests"
            value={view}
            onChange={setView}
            options={[
              { value: "open", label: "Open", count: rows ? ofKind.filter((row) => inView(row, "open")).length : undefined },
              { value: "unassigned", label: "Unassigned", count: rows ? ofKind.filter((row) => inView(row, "unassigned")).length : undefined },
              { value: "overdue", label: "Past due", count: rows ? ofKind.filter((row) => inView(row, "overdue")).length : undefined },
              { value: "closed", label: "Closed" },
              { value: "all", label: "All" },
            ]}
          />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="w-44">
              <Select value={kind} onValueChange={(next) => setKind((next ?? "") as typeof kind)} options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value: value, label: label }))} emptyLabel="All kinds" placeholder="All kinds" aria-label="Kind" />
            </div>
            <label className="relative block w-full sm:w-60">
              <span className="sr-only">Search requests</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Reference, email or business" type="search" className="pl-9" />
            </label>
          </div>
        </div>
        {rows === undefined ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState className="m-4 border-none" title={view === "open" && !needle ? "No open requests" : "Nothing matches"} body={view === "open" && !needle ? "Every request from the public site has been handled." : "Try another view, kind or search."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2.5 font-medium sm:pl-5">Request</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">From</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium lg:table-cell">Owner</th>
                  <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">Received</th>
                  <th scope="col" className="px-3 py-2.5 font-medium sm:pr-5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((row) => (
                  <tr key={row.id} className="group relative hover:bg-muted/40">
                    <td className="px-4 py-3 sm:pl-5">
                      <Link href={`/staff/requests/${row.id}`} className="grid gap-0.5 focus-visible:outline-2 focus-visible:outline-brand-500 after:absolute after:inset-0">
                        <span className="font-medium text-strong group-hover:underline">
                          {KIND_LABEL[row.kind]}
                          {row.subtype ? ` · ${SUBTYPE_LABEL[row.subtype] ?? row.subtype}` : ""}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {row.reference}
                          <span className="font-sans md:hidden"> · {row.requester.email}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="hidden max-w-64 px-3 py-3 md:table-cell">
                      <span className="block truncate text-strong">{row.requester.email}</span>
                      {row.businessName ? <span className="block truncate text-xs text-muted-foreground">re: {row.businessName}</span> : null}
                    </td>
                    <td className="hidden px-3 py-3 lg:table-cell">{row.assignedName ? <span className="flex items-center gap-2 text-strong"><Monogram name={row.assignedName} className="size-6 text-[10px]" />{row.assignedName}</span> : <span className="text-muted-foreground">Unassigned</span>}</td>
                    <td className="hidden px-3 py-3 text-xs whitespace-nowrap text-muted-foreground sm:table-cell">
                      {ago(row.receivedAt, now)}
                      {row.dueOn ? <span className={cn("block", overdue(row) ? "font-medium text-destructive-foreground" : "")}>due {row.dueOn}</span> : null}
                    </td>
                    <td className="px-3 py-3 sm:pr-5">{statusBadge(row.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

export function RequestDetail() {
  const params = useParams<{ id: string }>();
  const requestId = params.id as Id<"trustRequests">;
  const request = useQuery(api.requests.get, { requestId });
  if (request === undefined) return <Skeleton className="h-80 rounded-2xl" />;
  const name = (by: string | undefined) => (by ? (request.names[by] ?? by) : "");
  const open = OPEN.has(request.status);
  return (
    <>
      <Link href="/staff/requests" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-strong">
        <ArrowLeft className="size-4" aria-hidden />
        All requests
      </Link>
      <PageHeader title={`${KIND_LABEL[request.kind]} request ${request.reference}`} lead={`Received ${when(request.receivedAt)}`} actions={statusBadge(request.status)} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid h-fit gap-5">
          <Panel title="What they sent">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <Item label="Email" value={request.requester.email} />
              <Item label="Name" value={request.requester.name} />
              <Item label="Relationship" value={RELATIONSHIP_LABEL[request.requester.relationship]} />
              <Item label="Asking for" value={request.subtype ? SUBTYPE_LABEL[request.subtype] : null} />
              <Item label="Business named" value={request.businessName} />
              <Item label="Company" value={request.company} />
              <Item label="Role" value={request.role} />
              <Item label="What is affected" value={request.affected} />
              <Item label="Severity they gave" value={request.severityGuess} />
            </dl>
            {request.questions ? <Body label="Questions" text={request.questions} /> : null}
            {request.details ? <Body label="Details" text={request.details} /> : null}
          </Panel>
          {request.kind === "privacy" && request.subtype === "deletion" && request.companyId ? <CompanyDeletionPanel requestId={requestId} /> : null}
          <Panel title="History">
            <ol className="grid gap-2 text-sm">
              {[...request.actions.map((row) => ({ ...row, kind: "action" as const })), ...request.notes.map((row) => ({ ...row, action: "note", detail: row.text, kind: "note" as const }))]
                .sort((a, b) => a.at - b.at)
                .map((row, index) => (
                  <li key={index} className={cn("rounded-lg px-3 py-2", row.kind === "note" ? "bg-brand-500/5" : "bg-overlay/[0.03]")}>
                    <p className="text-xs text-muted-foreground">
                      {when(row.at)} · {name(row.by)}
                      {row.kind === "note" ? " · note" : ""}
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap text-strong">{row.detail}</p>
                  </li>
                ))}
            </ol>
            <NoteForm requestId={requestId} />
          </Panel>
        </div>
        <div className="grid h-fit gap-5">
          <Panel title="Handling">
            <dl className="mb-4 grid gap-2 text-sm">
              <Item label="Assigned to" value={request.assignedTo ? name(request.assignedTo) : "Nobody"} />
              <Item label="Due" value={request.dueOn ?? "Not set"} />
              <Item label="Routing" value={request.routing === "business" ? `To the business${request.companyName ? `: ${request.companyName}` : ""}` : "Selestial answers"} />
              <Item label="Identity checked" value={request.verification.verifiedAt ? `${request.verification.method} (${when(request.verification.verifiedAt)})` : "Not yet"} />
              <Item label="Our inbox told" value={request.notify.state === "sent" ? "Yes" : request.notify.problem ? `No: ${request.notify.problem}` : `Not yet (${request.notify.attempts} tries)`} />
            </dl>
            {open ? <Handling requestId={requestId} status={request.status} dueOn={request.dueOn ?? ""} /> : null}
          </Panel>
          {request.completion ? (
            <Panel title="Outcome">
              <p className="text-sm text-strong">{request.completion.outcome}</p>
              {request.completion.limitation ? <p className="mt-2 text-sm text-muted-foreground">Limitation: {request.completion.limitation}</p> : null}
              <p className="mt-2 text-xs text-muted-foreground">
                {name(request.completion.by)}, {when(request.completion.at)}
              </p>
            </Panel>
          ) : open ? (
            <>
              {request.kind === "privacy" ? <Routing requestId={requestId} /> : null}
              <Complete requestId={requestId} />
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}

function Item({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-strong">{value}</dd>
    </div>
  );
}

function Body({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 rounded-lg bg-overlay/[0.03] px-3 py-2 text-sm whitespace-pre-wrap text-strong">{text}</p>
    </div>
  );
}

function NoteForm({ requestId }: { requestId: Id<"trustRequests"> }) {
  const add = useMutation(api.requests.note);
  const { busy, error, run } = useRun();
  const [text, setText] = useState("");
  return (
    <form
      className="mt-4 grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await add({ requestId, text });
          setText("");
        });
      }}
    >
      <Field label="Add a note">
        <TextArea value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      <FormError message={error} />
      <div>
        <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}>
          Add note
        </Button>
      </div>
    </form>
  );
}

function Handling({ requestId, status, dueOn }: { requestId: Id<"trustRequests">; status: string; dueOn: string }) {
  const staff = useQuery(api.staff.list, {});
  const assign = useMutation(api.requests.assign);
  const setStatus = useMutation(api.requests.setStatus);
  const setDue = useMutation(api.requests.setDue);
  const verify = useMutation(api.requests.recordVerification);
  const { busy, error, run } = useRun();
  const [method, setMethod] = useState("");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [due, setDueValue] = useState(dueOn);
  return (
    <div className="grid gap-4 border-t border-border pt-4">
      <Field label="Assign to">
        <Select
          value={assignee}
          onValueChange={(next) => {
            setAssignee(next);
            void run(() => assign({ requestId, staffId: next as Id<"staff"> | null }));
          }}
          options={(staff ?? []).map((person) => ({ value: person.id, label: person.name }))}
          loading={staff === undefined}
          emptyLabel="Choose"
          placeholder="Choose"
          searchable="auto"
        />
      </Field>
      <Field label="Status">
        <Select value={status} onValueChange={(next) => void run(() => setStatus({ requestId, status: (next ?? "") as "received" }))} options={["received", "verifying", "in_progress", "waiting_on_requester", "routed_to_business", "spam"].map((value) => ({ value: value, label: STATUS_LABEL[value] }))} />
      </Field>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => setDue({ requestId, dueOn: due || null }));
        }}
      >
        <Field label="Due on" hint="Set by you. Not a computed legal deadline." className="flex-1">
          <TextInput type="date" value={due} onChange={(event) => setDueValue(event.target.value)} />
        </Field>
        <Button type="submit" size="sm" loading={busy}>
          Set
        </Button>
      </form>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await verify({ requestId, method });
            setMethod("");
          });
        }}
      >
        <Field label="How you confirmed who they are" className="flex-1">
          <TextInput value={method} onChange={(event) => setMethod(event.target.value)} placeholder="Replied from the address on file…" />
        </Field>
        <Button type="submit" size="sm" loading={busy} disabled={!method.trim()}>
          Record
        </Button>
      </form>
      <FormError message={error} />
    </div>
  );
}

function Routing({ requestId }: { requestId: Id<"trustRequests"> }) {
  const [search, setSearch] = useState("");
  const found = useQuery(api.requests.findCompanies, { search });
  const route = useMutation(api.requests.route);
  const { busy, error, run } = useRun();
  return (
    <Panel title="Who answers">
      <p className="text-sm text-muted-foreground">If the person is a customer, cleaner or applicant of a cleaning company, that company decides. Find it and route the request to it.</p>
      <Field label="Find the company" className="mt-3">
        <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Two letters or more" />
      </Field>
      <ul className="mt-2 grid gap-1">
        {(found ?? []).map((company) => (
          <li key={company.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
            <span className="text-strong">{company.name}</span>
            <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => route({ requestId, routing: "business", companyId: company.id }))}>
              Route here
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-3">
        <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => route({ requestId, routing: "selestial" }))}>
          Selestial answers this one
        </Button>
      </div>
      <FormError message={error} />
    </Panel>
  );
}

function Complete({ requestId }: { requestId: Id<"trustRequests"> }) {
  const complete = useMutation(api.requests.complete);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState("");
  const [limitation, setLimitation] = useState("");
  return (
    <Panel title="Close the request">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => complete({ requestId, outcome, limitation: limitation || undefined }));
        }}
      >
        <Field label="What was done">
          <TextArea value={outcome} onChange={(event) => setOutcome(event.target.value)} required />
        </Field>
        <Field label="Anything that could not be done, and why" hint="Leave empty if everything asked for was done.">
          <TextArea value={limitation} onChange={(event) => setLimitation(event.target.value)} />
        </Field>
        <FormError message={error} />
        <div>
          <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!outcome.trim()}>
            Close request
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// ── Trust records ─────────────────────────────────────────────────────────────────────────────────

const CLAIM_STATUS_LABEL: Record<string, string> = {
  implemented_verified: "Implemented, verified",
  implemented_unverified: "Implemented, not verified",
  planned: "Planned",
  external_setup: "Needs outside setup",
  decision_required: "Needs a decision",
};
const PROVIDER_STATUS_LABEL: Record<string, string> = { in_use: "In use", connected_not_live: "Set up, not live", planned: "Planned" };

export function TrustRecords() {
  const data = useQuery(api.trust.admin, {});
  const changes = useQuery(api.trust.changes, { limit: 50 });
  if (data === undefined) return <Skeleton className="h-80 rounded-2xl" />;
  const canEdit = data.viewer.canEdit;
  return (
    <>
      <PageHeader eyebrow="Trust & content" title="Trust records" lead="What the public pages say about Selestial. Only rows marked verified and public are shown on the site. Every change needs a note and is logged with before and after." />
      {!data.seeded ? <p className="mb-4 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm text-strong">The record has not been seeded, so the site shows the built-in starting facts.</p> : null}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Published documents" value={data.publications.filter((row) => row.status === "published").length} tone="success" hint={`${data.publications.length} in all`} />
        <StatTile label="Claims on the site" value={data.claims.filter((claim) => claim.public && claim.status === "implemented_verified").length} tone="brand" hint={`${data.claims.length} claims recorded`} />
        <StatTile label="Providers needing review" value={data.providers.filter((provider) => provider.reviewStatus !== "verified").length} tone={data.providers.some((provider) => provider.reviewStatus !== "verified") ? "warning" : "neutral"} hint={`${data.providers.length} providers`} />
        <StatTile label="Changes logged" value={changes?.length} hint="The last 50" />
      </div>
      <div className="grid gap-5">
        {data.settings ? <OperatorSettings settings={data.settings} canEdit={canEdit} /> : null}
        <Panel title="Documents">
          <ul className="grid gap-2">
            {data.publications.map((row) => (
              <PublicationRow key={row.documentId} row={row} canEdit={canEdit} />
            ))}
          </ul>
        </Panel>
        <Panel title="Claims">
          <ul className="grid gap-2">
            {data.claims.map((claim) => (
              <ClaimRow key={claim.key} claim={claim} canEdit={canEdit} />
            ))}
          </ul>
        </Panel>
        <Panel title="Providers">
          <ul className="grid gap-2">
            {data.providers.map((provider) => (
              <ProviderRow key={provider.key} provider={provider} canEdit={canEdit} />
            ))}
          </ul>
        </Panel>
        <Panel title="Change log">
          {changes === undefined ? (
            <Skeleton className="h-24" />
          ) : changes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <ol className="grid gap-1.5 text-sm">
              {changes.map((change) => (
                <li key={change._id} className="rounded-lg bg-overlay/[0.03] px-3 py-2">
                  <p className="text-xs text-muted-foreground">
                    {when(change.at)} · {change.table} · {change.key}
                  </p>
                  <p className="text-strong">{change.note}</p>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </>
  );
}

type Settings = { legalEntity: string; mailingAddress: string; governingPlace: string; contacts: { security: string; privacy: string; support: string }; securityTxtExpiresOn: string; verified: { legalEntity: boolean; mailingAddress: boolean; security: boolean; privacy: boolean; support: boolean } };

/** Who operates Selestial and how to reach it. A detail reaches the public pages only when ticked as verified. */
function OperatorSettings({ settings, canEdit }: { settings: Settings; canEdit: boolean }) {
  const update = useMutation(api.trust.updateSettings);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState(settings);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  const text = (label: string, value: string, change: (value: string) => void, verifiedKey?: keyof Settings["verified"]) => (
    <div className="grid gap-1">
      <Field label={label}>
        <TextInput value={value} onChange={(event) => (setSaved(false), change(event.target.value))} disabled={!canEdit} />
      </Field>
      {verifiedKey ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={form.verified[verifiedKey]} disabled={!canEdit} onCheckedChange={(checked) => (setSaved(false), setForm({ ...form, verified: { ...form.verified, [verifiedKey]: checked } }))} />
          Verified, show it in public
        </label>
      ) : null}
    </div>
  );
  return (
    <Panel title="Operator and contacts">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await update({ ...form, note });
            setNote("");
            setSaved(true);
          });
        }}
      >
        {text("Legal entity", form.legalEntity, (value) => setForm({ ...form, legalEntity: value }), "legalEntity")}
        {text("Mailing address", form.mailingAddress, (value) => setForm({ ...form, mailingAddress: value }), "mailingAddress")}
        {text("Governing law", form.governingPlace, (value) => setForm({ ...form, governingPlace: value }))}
        {text("security.txt expires on (YYYY-MM-DD)", form.securityTxtExpiresOn, (value) => setForm({ ...form, securityTxtExpiresOn: value }))}
        {text("Security contact", form.contacts.security, (value) => setForm({ ...form, contacts: { ...form.contacts, security: value } }), "security")}
        {text("Privacy contact", form.contacts.privacy, (value) => setForm({ ...form, contacts: { ...form.contacts, privacy: value } }), "privacy")}
        {text("Support contact", form.contacts.support, (value) => setForm({ ...form, contacts: { ...form.contacts, support: value } }), "support")}
        {canEdit ? (
          <div className="grid gap-2 sm:col-span-2">
            <Field label="Why this changed" hint="Kept in the change log with what it was before.">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} required />
            </Field>
            <FormError message={error} />
            {saved ? <p role="status" className="text-sm text-success-foreground">Saved. The public pages pick it up within five minutes.</p> : null}
            <div>
              <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!note.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

type Provider = { key: string; name: string; purpose: string; dataHandled: string; locations: string | null; agreementRef: string | null; policyUrl: string | null; status: "in_use" | "connected_not_live" | "planned"; reviewStatus: "verified" | "needs_review"; reviewedOn: string; publicNote?: string };

function ProviderRow({ provider, canEdit }: { provider: Provider; canEdit: boolean }) {
  const upsert = useMutation(api.trust.upsertProvider);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...provider, locations: provider.locations ?? "", agreementRef: provider.agreementRef ?? "", policyUrl: provider.policyUrl ?? "", publicNote: provider.publicNote ?? "" });
  const [note, setNote] = useState("");
  const setValue = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValue(key, event.target.value);
  return (
    <li className="rounded-xl border border-border px-3.5 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-strong">{provider.name}</p>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline">{PROVIDER_STATUS_LABEL[provider.status]}</Badge>
          <Badge variant={provider.reviewStatus === "verified" ? "success" : "warning"}>{provider.reviewStatus === "verified" ? "Reviewed" : "Needs review"}</Badge>
          {canEdit ? (
            <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? "Close" : "Edit"}
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-muted-foreground">{provider.purpose}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Locations: {provider.locations ?? "not verified"} · Agreement: {provider.agreementRef ?? "none on file"} · Reviewed {provider.reviewedOn}
      </p>
      {open ? (
        <form
          className="mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await upsert({
                key: provider.key,
                name: form.name,
                purpose: form.purpose,
                dataHandled: form.dataHandled,
                locations: form.locations.trim() || null,
                agreementRef: form.agreementRef.trim() || null,
                policyUrl: form.policyUrl.trim() || null,
                status: form.status,
                reviewStatus: form.reviewStatus,
                reviewedOn: form.reviewedOn,
                publicNote: form.publicNote,
                note,
              });
              setNote("");
              setOpen(false);
            });
          }}
        >
          <Field label="Name">
            <TextInput value={form.name} onChange={set("name")} required />
          </Field>
          <Field label="Status">
            <Select value={form.status} onValueChange={(next) => setValue("status", next ?? "")} options={Object.entries(PROVIDER_STATUS_LABEL).map(([value, label]) => ({ value: value, label: label }))} searchable="auto" />
          </Field>
          <Field label="What it does for us" className="sm:col-span-2">
            <TextInput value={form.purpose} onChange={set("purpose")} required />
          </Field>
          <Field label="Data it handles" className="sm:col-span-2">
            <TextInput value={form.dataHandled} onChange={set("dataHandled")} required />
          </Field>
          <Field label="Where it processes data" hint="Leave empty until checked against the provider's terms.">
            <TextInput value={form.locations} onChange={set("locations")} />
          </Field>
          <Field label="Data processing agreement" hint="A reference to where the signed terms are kept. Never public.">
            <TextInput value={form.agreementRef} onChange={set("agreementRef")} />
          </Field>
          <Field label="Privacy policy address">
            <TextInput value={form.policyUrl} onChange={set("policyUrl")} />
          </Field>
          <Field label="Public note">
            <TextInput value={form.publicNote} onChange={set("publicNote")} />
          </Field>
          <Field label="Review">
            <Select value={form.reviewStatus} onValueChange={(next) => setValue("reviewStatus", next ?? "")} options={[{ value: "verified", label: "Reviewed" }, { value: "needs_review", label: "Needs review" }]} />
          </Field>
          <Field label="Reviewed on">
            <TextInput type="date" value={form.reviewedOn} onChange={set("reviewedOn")} required />
          </Field>
          <Field label="Why this changed" className="sm:col-span-2">
            <TextInput value={note} onChange={(event) => setNote(event.target.value)} required />
          </Field>
          <div className="grid gap-2 sm:col-span-2">
            <FormError message={error} />
            <div>
              <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!note.trim()}>
                Save provider
              </Button>
            </div>
          </div>
        </form>
      ) : null}
    </li>
  );
}

type Publication = { documentId: string; title: string; effectiveOn: string; status: "published" | "draft" | "withdrawn"; publishedAt: number | null; approvalNote: string | null };

function PublicationRow({ row, canEdit }: { row: Publication; canEdit: boolean }) {
  const set = useMutation(api.trust.setPublication);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const next = row.status === "published" ? "withdrawn" : "published";
  return (
    <li className="rounded-xl border border-border px-3.5 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-strong">
          {row.title} <span className="font-normal text-muted-foreground">· {row.documentId}</span>
        </p>
        <Badge variant={row.status === "published" ? "success" : row.status === "withdrawn" ? "error" : "outline"}>{row.status}</Badge>
      </div>
      {row.approvalNote ? <p className="mt-1 text-xs text-muted-foreground">{row.approvalNote}</p> : null}
      {canEdit ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await set({ documentId: row.documentId, status: next, note });
              setNote("");
            });
          }}
        >
          <Field label="Why" className="min-w-56 flex-1">
            <TextInput value={note} onChange={(event) => setNote(event.target.value)} required />
          </Field>
          <Button type="submit" size="sm" loading={busy} disabled={!note.trim()}>
            {next === "published" ? "Publish" : "Withdraw"}
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

type Claim = { key: string; area: string; text: string; evidence: string; status: string; reviewedOn: string; public: boolean };

function ClaimRow({ claim, canEdit }: { claim: Claim; canEdit: boolean }) {
  const upsert = useMutation(api.trust.upsertClaim);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const shown = claim.public && claim.status === "implemented_verified";
  return (
    <li className="rounded-xl border border-border px-3.5 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-xs text-muted-foreground">
          {claim.key} · {claim.area}
        </p>
        <div className="flex gap-1.5">
          <Badge variant={claim.status === "implemented_verified" ? "success" : "outline"}>{CLAIM_STATUS_LABEL[claim.status] ?? claim.status}</Badge>
          <Badge variant={shown ? "info" : "outline"}>{shown ? "On the site" : "Not on the site"}</Badge>
        </div>
      </div>
      <p className="mt-1 text-strong">{claim.text}</p>
      <p className="mt-1 text-xs text-muted-foreground">Evidence: {claim.evidence}</p>
      {canEdit ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await upsert({ key: claim.key, area: claim.area as "access", text: claim.text, evidence: claim.evidence, status: claim.status as "planned", reviewedOn: claim.reviewedOn, public: !claim.public, note });
              setNote("");
            });
          }}
        >
          <Field label="Why" className="min-w-56 flex-1">
            <TextInput value={note} onChange={(event) => setNote(event.target.value)} required />
          </Field>
          <Button type="submit" size="sm" loading={busy} disabled={!note.trim()}>
            {claim.public ? "Stop showing" : "Mark public"}
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

// ── Companies (texting registration and suspension) ───────────────────────────────────────────────

type PickedCompany = { id: Id<"companies">; name: string; plan: Doc<"companies">["plan"] };

export function Companies() {
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const wanted = params.get("company");
  const found = useQuery(api.requests.findCompanies, { search });
  const [picked, setPicked] = useState<PickedCompany | null>(null);
  // Arriving from the jump menu with a company named: pick it once the search finds it.
  const fromLink = !picked && wanted ? (found ?? []).find((company) => company.id === wanted) ?? null : null;
  const current = picked ?? fromLink;
  const searching = search.trim().length >= 2;
  return (
    <>
      <PageHeader eyebrow="Operate" title="Companies" lead="Confirm a carrier registration after checking it with the texting provider, suspend a company's sending, or open its workspace in an Admin Support Session. Outside a session, staff see names only." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] [&>*]:min-w-0">
        <Panel flush className="h-fit lg:sticky lg:top-20">
          <div className="border-b border-border p-3">
            <label className="relative block">
              <span className="sr-only">Find a company</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <TextInput autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a company by name" type="search" className="pl-9" />
            </label>
          </div>
          {!searching ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Type two letters or more.</p>
          ) : found === undefined ? (
            <div className="p-3">
              <Skeleton className="h-24" />
            </div>
          ) : found.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No company by that name.</p>
          ) : (
            <ul className="max-h-[60dvh] divide-y divide-border overflow-y-auto">
              {found.map((company) => {
                const on = current?.id === company.id;
                return (
                  <li key={company.id}>
                    <button type="button" onClick={() => setPicked(company)} aria-pressed={on} className={cn("flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500", on ? "bg-brand-500/10" : "hover:bg-muted/50")}>
                      <Monogram name={company.name} />
                      <span className="min-w-0 flex-1 truncate font-medium text-strong">{company.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        {current ? (
          <CompanyActions key={current.id} company={current} />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-brand-950 text-brand-300">
              <Building2 className="size-5" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-strong">Choose a company</p>
            <p className="max-w-sm text-sm text-muted-foreground">Find it on the left. You&rsquo;ll see its texting registration, sending suspension, and the way into its workspace.</p>
          </div>
        )}
      </div>
      <div className="mt-5">
        <TestCompaniesPanel />
      </div>
    </>
  );
}

function CompanyActions({ company }: { company: PickedCompany }) {
  const setRegistration = useMutation(api.compliance.setRegistration);
  const setSuspended = useMutation(api.compliance.setSuspended);
  const { busy, error, run } = useRun();
  const [status, setStatus] = useState<"approved" | "rejected" | "submitted" | "not_started">("approved");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  return (
    <Panel
      title={company.name}
      action={
        <Button size="sm" variant="primary" onClick={() => setOpening(true)}>
          <ExternalLink aria-hidden className="size-4" />
          Open company workspace
        </Button>
      }
    >
      <OpenWorkspaceDialog open={opening} onClose={() => setOpening(false)} company={{ id: company.id, name: company.name }} />
      <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Carrier registration</h3>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await setRegistration({ companyId: company.id, status, reference: reference || undefined, note: note || undefined });
            setDone("Registration recorded.");
          });
        }}
      >
        <Field label="Carrier registration">
          <Select value={status} onValueChange={(next) => setStatus((next ?? "") as typeof status)} options={[{ value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }, { value: "submitted", label: "Submitted" }, { value: "not_started", label: "Not started" }]} />
        </Field>
        <Field label="Provider reference">
          <TextInput value={reference} onChange={(event) => setReference(event.target.value)} />
        </Field>
        <Field label="Note to the company" hint="They see this in their settings.">
          <TextInput value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <div className="sm:col-span-3">
          <Button type="submit" variant="primary" size="sm" loading={busy}>
            Record registration
          </Button>
        </div>
      </form>
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Emergency suspension</h3>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => void run(async () => (await setSuspended({ companyId: company.id, suspended: true, note }), setDone("Sending suspended.")))}>
          Suspend sending
        </Button>
        <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => void run(async () => (await setSuspended({ companyId: company.id, suspended: false, note }), setDone("Sending resumed.")))}>
          Lift suspension
        </Button>
        <p className="w-full rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          Needs the Emergency suspension capability and a note above. Every outbound text and email for this company, from people and agents, is refused at the moment it would go, until lifted. Incoming texts are still received and opt-outs (STOP) are still recorded and honored, but their confirmation replies aren&rsquo;t sent while suspended. Delivery reports and billing keep working. A message the provider already accepted can&rsquo;t be recalled. Lifting it releases nothing that was refused.
        </p>
      </div>
      <WorkflowsSwitch companyId={company.id} />
      <AssistantsSwitch companyId={company.id} />
      <SignOnSwitch companyId={company.id} />
      <ObjectivesSwitch companyId={company.id} />
      <CollaborationSwitch companyId={company.id} />
      <InternalCompanySwitch companyId={company.id} />
      <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
        Plan: {planName(company.plan) ?? "none verified"}. Plans are bought and changed through Autumn, never set here.
      </p>
      {done ? <p role="status" className="mt-2 text-sm text-success-foreground">{done}</p> : null}
      <FormError message={error} />
    </Panel>
  );
}

/**
 * Whether the company is one of Selestial's own or an internal test company (convex/intelligence/internal.ts). Marked,
 * its agent work that has no price in production runs as test work, uncharged and paid by Selestial. Admin only, with
 * a note; every change is kept.
 */
function InternalCompanySwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.intelligence.api.internalStatus, { companyId });
  const now = useNow();
  const setInternal = useMutation(api.intelligence.api.setInternal);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const change = (internal: boolean) =>
    void run(async () => {
      await setInternal({ companyId, internal, note: note.trim() });
      setNote("");
      setDone(internal ? "Marked internal. Its unpriced agent work now runs as test work." : "No longer internal. Unpriced agent work is blocked in production again.");
    });
  return (
    <section aria-label="Internal test company">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Internal test company</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.internal ? "info" : "outline"} size="sm">
              {status.internal ? "Internal" : "Customer"}
            </Badge>
            <span className="text-muted-foreground">
              {status.history[0] ? `${status.history[0].internal ? "Marked internal" : "Mark taken off"} ${ago(status.history[0].at, now)} by ${status.history[0].by}: “${status.history[0].note}”.` : "Never marked."}
              {` ${status.testWork.runs}${status.testWork.capped ? "+" : ""} uncharged agent runs in the last ${status.testWork.days} days`}
              {status.testWork.costMicros !== null ? `, $${(status.testWork.costMicros / 1_000_000).toFixed(2)} of model cost` : ""}.
            </span>
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={status.internal ? "Why it is no longer an internal company" : "Which team or test this company is for"} />
            </Field>
            {status.internal ? (
              <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => change(false)}>
                Take off the mark
              </Button>
            ) : (
              <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => change(true)}>
                Mark internal
              </Button>
            )}
          </div>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Admins only, with a note; every change is kept. Marked internal, this company&rsquo;s agent work that has no price in production (billing not connected, or no published rate) runs as test work: uncharged, paid by Selestial, and not raised as an unmetered-work alert. Unreleased agents stay unreleased, and a company with billing and a price is charged as usual.
          </p>
          {done ? <p role="status" className="text-sm text-success-foreground">{done}</p> : null}
          <FormError message={error} />
        </div>
      )}
    </section>
  );
}

/**
 * Single sign-on for one company: whether it is offered (each connection costs Selestial money), and the way to let a team
 * back in when its own identity provider has locked everyone out. Admin only, with a reason, recorded.
 */
function SignOnSwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.singleSignOn.staffStatus, { companyId });
  const now = useNow();
  const setOpen = useMutation(api.singleSignOn.setOpen);
  const turnOff = useMutation(api.singleSignOn.staffTurnOff);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const act = (what: () => Promise<unknown>) => void run(async () => (await what(), setNote("")));
  return (
    <section aria-label="Single sign-on">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Single sign-on</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.open || status.inPlan ? "success" : "outline"} size="sm">
              {status.inPlan ? "In their plan" : status.open ? "Offered" : "Not offered"}
            </Badge>
            <span className="text-muted-foreground">
              {status.changedAt ? `Changed ${ago(status.changedAt, now)}${status.by ? ` by ${status.by}` : ""}${status.note ? `: “${status.note}”` : ""}.` : status.inPlan ? "Nothing to do here: the Owner sets it up in Settings." : "Off until you offer it. Each company's connection counts toward the sign-in service's bill."}
              {status.connection ? ` ${status.connection.domain}: ${status.connection.onAt ? `on since ${ago(status.connection.onAt, now)}` : status.connection.made ? "connected, off" : status.connection.proved ? "domain proved" : "domain not proved"}.` : ""}
            </span>
          </p>
          {status.connection?.problem ? <p className="text-sm text-strong">{status.connection.problem}</p> : null}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder="Who asked, and what was agreed" />
            </Field>
            {status.inPlan ? null : (
              <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => act(() => setOpen({ companyId, open: !status.open, note: note.trim() }))}>
                {status.open ? "Stop offering" : "Offer it"}
              </Button>
            )}
            {status.connection?.onAt ? (
              <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => act(() => turnOff({ companyId, note: note.trim() }))}>
                Turn it off for them
              </Button>
            ) : null}
          </div>
          <FormError message={error} />
        </div>
      )}
    </section>
  );
}

/**
 * Outside assistants (MCP) for one company: open unless staff close it, and whether anything
 * is getting through. Counts and times only: never a token, a question or an answer. Admin only, with a reason, recorded.
 */
function AssistantsSwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.mcpStaff.status, { companyId });
  const now = useNow();
  const setOpen = useMutation(api.mcpStaff.setOpen);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const change = (open: boolean) =>
    void run(async () => {
      await setOpen({ companyId, open, note: note.trim() });
      setNote("");
      setDone(open ? "Assistants opened. The Owner can give one access in Settings › Assistants." : "Assistants closed. Every assistant is refused from its next question.");
    });
  return (
    <section aria-label="Assistants">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Assistants (MCP)</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.open ? "success" : "outline"} size="sm">
              {status.open ? "Open" : "Closed"}
            </Badge>
            <span className="text-muted-foreground">
              {status.changedAt ? `${status.open ? "Opened" : "Closed"} ${ago(status.changedAt, now)}${status.by ? ` by ${status.by}` : ""}${status.note ? `: “${status.note}”` : ""}.` : "Open by default."}
            </span>
          </p>
          {!status.serverOn ? <p className="text-sm text-strong">The endpoint is off for everyone (MCP_SERVER on the backend).</p> : null}
          {status.open && status.blocked ? <p className="text-sm text-strong">Refused at the moment: {status.blocked === "You stopped assistant access" ? "the Owner stopped it" : status.blocked.toLowerCase()}.</p> : null}
          <p className="text-sm text-muted-foreground">
            {status.activeAccess} with access · Managers {status.managersAllowed ? "allowed" : "not allowed"} · last answered {status.lastSuccessAt ? ago(status.lastSuccessAt, now) : "never"} · in 7 days: {status.week.allowed}
            {status.week.more ? "+" : ""} allowed
            {status.week.refusals.length ? `, refused: ${status.week.refusals.map((row) => `${row.words.toLowerCase()} (${row.count})`).join(", ")}` : ", none refused"}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={status.open ? "What went wrong" : "Why it's safe to open again"} />
            </Field>
            <Button size="sm" variant={status.open ? "destructive-outline" : "outline"} loading={busy} disabled={!note.trim()} onClick={() => change(!status.open)}>
              {status.open ? "Close assistants" : "Open assistants"}
            </Button>
          </div>
          {done ? <p role="status" className="text-sm text-success-foreground">{done}</p> : null}
          <FormError message={error} />
        </div>
      )}
    </section>
  );
}

/**
 * Selestial Workflows for one company: the rollout switch and the emergency stop. Off, the company can still draft
 * and test, and nothing it published runs; on, its Owner can publish. Admin only, with a note, and recorded.
 */
function WorkflowsSwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.workflows.staffStatus, { companyId });
  const now = useNow();
  const setEnabled = useMutation(api.workflows.setEnabled);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const change = (enabled: boolean) =>
    void run(async () => {
      await setEnabled({ companyId, enabled, note: note.trim() });
      setNote("");
      setDone(enabled ? "Workflows switched on." : "Workflows switched off. Everything they added stopped at once.");
    });
  return (
    <section aria-label="Selestial Workflows">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Selestial Workflows</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.enabled ? "success" : "outline"} size="sm">
              {status.enabled ? "On" : "Off"}
            </Badge>
            <span className="text-muted-foreground">
              {status.byDefault && status.enabled ? "On, as for every company nobody has set." : status.changedAt ? `${status.enabled ? "Switched on" : "Switched off"} ${ago(status.changedAt, now)}${status.by ? ` by ${status.by}` : ""}${status.note ? `: “${status.note}”` : ""}.` : "Never switched on."}
            </span>
          </p>
          {status.platformStopped ? (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-strong">
              The platform stop is on (WORKFLOWS_STOPPED): no company&rsquo;s published workflows run, whatever this switch says. Unset it in the deployment&rsquo;s settings to lift it.
            </p>
          ) : null}
          <WorkflowsDiagnostics companyId={companyId} />
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={status.enabled ? "What went wrong, or why the pilot ended" : "The pilot or demo this is for"} />
            </Field>
            {status.enabled ? (
              <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => change(false)}>
                Switch off
              </Button>
            ) : (
              <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => change(true)}>
                Switch on
              </Button>
            )}
          </div>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Admins only, with a reason; it goes in the company&rsquo;s history. On: the company&rsquo;s Owner can publish the workflows they drafted and tested. Off: everything a published workflow added stops at once and Dispatch covers drop-outs as it did before; the answer window it last set stays in Dispatch&rsquo;s settings. Drafts and revisions are kept, so switching back on resumes them.
          </p>
          {done ? <p role="status" className="text-sm text-success-foreground">{done}</p> : null}
          <FormError message={error} />
          <WorkflowResults companyId={companyId} />
        </div>
      )}
    </section>
  );
}

const RUN_STATE: Record<string, { label: string; tone: "success" | "outline" | "warning" | "error" }> = {
  running: { label: "Running", tone: "success" },
  paused: { label: "Paused by the company", tone: "warning" },
  held: { label: "On hold by the company", tone: "warning" },
  stopped: { label: "Stopped by the company", tone: "warning" },
  nothing_published: { label: "Nothing published", tone: "outline" },
  company_off: { label: "Company switch off", tone: "outline" },
  platform_stopped: { label: "Platform stop", tone: "error" },
};

/** Per workflow: whether new work starts and why not, what is live and drafted, the last Test run and what is still running. */
function WorkflowsDiagnostics({ companyId }: { companyId: Id<"companies"> }) {
  const data = useQuery(api.workflowsStaff.diagnostics, { companyId });
  const now = useNow();
  if (data === undefined) return <Skeleton className="h-24" />;
  return (
    <ul className="grid gap-2" aria-label="Workflows for this company">
      {data.workflows.map((row) => (
        <li key={row.name} className="rounded-lg border border-border px-3 py-2 text-sm">
          <p className="flex flex-wrap items-center gap-2 text-strong">
            {row.title}
            <span className="text-xs text-muted-foreground">{row.agent}</span>
            <Badge variant={RUN_STATE[row.runState].tone} size="sm">
              {RUN_STATE[row.runState].label}
            </Badge>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {row.liveRevision > 0 ? `Revision ${row.liveRevision} live${row.publishedAt ? `, published ${ago(row.publishedAt, now)}` : ""}` : "Nothing published"}
            {row.draft ? `; draft version ${row.draft.version}${row.draft.stale ? " (live changed since it started)" : ""}` : ""}
            {row.lastRun ? `; last Test run ${row.lastRun.passed ? "passed" : "failed"} ${ago(row.lastRun.at, now)}` : "; never tested"}
            {row.testing ? "; a one-setting test is running" : ""}. {row.inFlight.words}
          </p>
        </li>
      ))}
    </ul>
  );
}

// ── Staff ─────────────────────────────────────────────────────────────────────────────────────────

type StaffRole = "admin" | "support" | "reviewer" | "growth";
const ROLE_NAME: Record<StaffRole, string> = { admin: "Admin", support: "Support", reviewer: "Reviewer", growth: "Growth" };
const SENSITIVE = ["communications.send", "billing.adjust", "records.destroy", "growth.publish", "growth.export", "growth.senders", "growth.finance"] as const;
const CAPABILITY_NAME: Record<string, string> = {
  "workspace.view": "View workspaces",
  "records.edit": "Edit records",
  "agents.recover": "Recover agent work",
  "communications.send": "Communication actions",
  "billing.adjust": "Billing adjustments",
  "records.destroy": "Destructive actions",
  "growth.read": "Growth: read",
  "growth.edit": "Growth: edit",
  "growth.send": "Growth: send",
  "growth.publish": "Growth: publish",
  "growth.export": "Growth: export and merge",
  "growth.senders": "Growth: senders and rules",
  "growth.finance": "Growth: revenue",
};

export function StaffPeople() {
  const me = useQuery(api.staff.me, {});
  const people = useQuery(api.staff.list, {});
  const add = useMutation(api.staff.add);
  const remove = useMutation(api.staff.remove);
  const setRole = useMutation(api.staff.setRole);
  const revoke = useMutation(api.staff.revokeCapability);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ name: "", email: "", role: "reviewer" as StaffRole });
  const [granting, setGranting] = useState<{ staffId: Id<"staff">; name: string } | null>(null);
  const admin = me?.role === "admin";
  return (
    <>
      <PageHeader eyebrow="Platform" title="Staff" lead="Selestial people who handle requests, trust records and operations. Admins and Support can open a company's workspace only in an Admin Support Session; sensitive capabilities are granted to each person." />
      {people ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="People" value={people.length} />
          <StatTile label="Admins" value={people.filter((person) => person.role === "admin").length} tone="brand" />
          <StatTile label="Sensitive grants" value={people.reduce((sum, person) => sum + person.granted.length, 0)} tone={people.some((person) => person.granted.length) ? "warning" : "neutral"} hint="Granted one person at a time" />
          <StatTile label="Not signed in yet" value={people.filter((person) => !person.joined).length} />
        </div>
      ) : null}
      <Panel title="Team" flush>
        {people === undefined ? (
          <div className="p-4">
            <Skeleton className="h-24" />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {people.map((person) => (
              <li key={person.id} className="grid gap-2.5 px-4 py-3.5 text-sm sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-3">
                    <Monogram name={person.name || person.email} className="size-9" />
                    <span className="min-w-0">
                      <span className="block font-medium text-strong">
                        {person.name}
                        {person.email === me?.email ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{person.email}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {admin && person.email !== me?.email ? (
                      <Select value={person.role} onValueChange={(next) => void run(() => setRole({ staffId: person.id, role: (next ?? "") as StaffRole }))} options={[{ value: "reviewer", label: "Reviewer" }, { value: "growth", label: "Growth" }, { value: "support", label: "Support" }, { value: "admin", label: "Admin" }]} className="h-8 w-32 py-0 text-xs" aria-label={`Role for ${person.name}`} />
                    ) : (
                      <Badge variant={person.role === "admin" ? "info" : "outline"}>{ROLE_NAME[person.role]}</Badge>
                    )}
                    {!person.joined ? <Badge variant="warning">Not signed in yet</Badge> : null}
                    {admin && person.email !== me?.email ? (
                      <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => remove({ staffId: person.id }))}>
                        Remove
                      </Button>
                    ) : null}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:pl-12">
                  {person.capabilities.length === 0 ? <span className="text-xs text-muted-foreground">Request queues only. Opens no company workspace.</span> : null}
                  {person.capabilities.map((capability) => {
                    const granted = person.granted.includes(capability);
                    return (
                      <Badge key={capability} variant={granted ? "warning" : "outline"} size="sm">
                        {CAPABILITY_NAME[capability] ?? capability}
                        {granted && admin ? (
                          <button type="button" aria-label={`Take back ${CAPABILITY_NAME[capability]} from ${person.name}`} className="ml-1 font-semibold" onClick={() => void run(() => revoke({ staffId: person.id, capability: capability as (typeof SENSITIVE)[number] }))}>
                            ×
                          </button>
                        ) : null}
                      </Badge>
                    );
                  })}
                  {admin ? (
                    <Button size="xs" variant="ghost" onClick={() => setGranting({ staffId: person.id, name: person.name })}>
                      Grant a capability
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {admin ? (
          <form
            className="grid gap-3 border-t border-border bg-muted/30 px-4 py-4 sm:grid-cols-4 sm:px-5"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await add(form);
                setForm({ name: "", email: "", role: "reviewer" });
              });
            }}
          >
            <Field label="Name">
              <TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            </Field>
            <Field label="Email" className="sm:col-span-2">
              <EmailInput value={form.email} onChange={(text) => setForm({ ...form, email: text })} required />
            </Field>
            <Field label="Role">
              <Select value={form.role} onValueChange={(next) => setForm({ ...form, role: (next ?? "") as StaffRole })} options={[{ value: "reviewer", label: "Reviewer" }, { value: "growth", label: "Growth" }, { value: "support", label: "Support" }, { value: "admin", label: "Admin" }]} />
            </Field>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase sm:order-first sm:col-span-4">Add someone</p>
            <div className="sm:col-span-4">
              <Button type="submit" size="sm" variant="primary" loading={busy}>
                Add to staff
              </Button>
            </div>
          </form>
        ) : null}
        <div className="px-4 pb-3 sm:px-5">
          <FormError message={error} />
        </div>
      </Panel>
      <Modal open={granting !== null} onClose={() => setGranting(null)} title={`Grant a capability to ${granting?.name ?? ""}`} description="Sensitive capabilities are never part of a role. Each grant is recorded with your reason. No support-session action uses them yet; they are ready for the actions that will.">
        {granting ? <GrantForm staffId={granting.staffId} onDone={() => setGranting(null)} /> : null}
      </Modal>
    </>
  );
}

function GrantForm({ staffId, onDone }: { staffId: Id<"staff">; onDone: () => void }) {
  const grant = useMutation(api.staff.grantCapability);
  const [capability, setCapability] = useState<(typeof SENSITIVE)[number]>("communications.send");
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  return (
    <form className="grid gap-3" onSubmit={(event) => (event.preventDefault(), void run(async () => (await grant({ staffId, capability, reason }), onDone())))}>
      <Field label="Capability">
        <Select value={capability} onValueChange={(next) => setCapability((next ?? "") as typeof capability)} options={SENSITIVE.map((item) => ({ value: item, label: CAPABILITY_NAME[item] }))} />
      </Field>
      <Field label="Why they need it">
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="sm" loading={busy} disabled={reason.trim().length < 5}>
        Grant
      </Button>
    </form>
  );
}

// ── Texting numbers and carrier registration ──────────────────────────────────────────────────────

const TEXTING_STATUS: Record<string, { label: string; variant: "info" | "warning" | "error" | "success" | "outline" }> = {
  requested: { label: "Waiting for Selestial review", variant: "warning" },
  approved: { label: "Approved · starting", variant: "info" },
  provisioning: { label: "Working", variant: "info" },
  waiting_on_carriers: { label: "With the carriers", variant: "info" },
  needs_you: { label: "Waiting on the owner", variant: "outline" },
  failed: { label: "Stopped", variant: "error" },
  interrupted: { label: "Suspended by carriers", variant: "error" },
  active: { label: "Active · number being given up", variant: "warning" },
};

/**
 * Selestial review: each company's texting registration and number, in its own name. Approving files the
 * brand and campaign on Selestial's Telnyx account and later buys the number, so only an admin approves or
 * runs one again. Raw provider states are shown here for staff only; owners see plain milestones.
 */
export function TextingQueue() {
  const rows = useQuery(api.texting.queue, {});
  const approve = useMutation(api.texting.approve);
  const reject = useMutation(api.texting.reject);
  const sendBack = useMutation(api.texting.sendBack);
  const retry = useMutation(api.texting.retry);
  const { busy, error, run } = useRun();
  const [acting, setActing] = useState<{ id: string; kind: "reject" | "back" } | null>(null);
  const [note, setNote] = useState("");
  return (
    <>
      <PageHeader eyebrow="Messaging" title="Texting reviews" lead="Selestial review for business texting. Each company registers in its own name, with its own privacy policy and texting terms. Approving files the registration with the carriers; the number is bought only after they approve." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Waiting for review" value={rows?.filter((row) => row.status === "requested").length} tone={rows?.some((row) => row.status === "requested") ? "warning" : "neutral"} />
        <StatTile label="With the carriers" value={rows?.filter((row) => ["approved", "provisioning", "waiting_on_carriers"].includes(row.status)).length} tone="info" />
        <StatTile label="Waiting on the owner" value={rows?.filter((row) => row.status === "needs_you").length} />
        <StatTile label="Stopped or suspended" value={rows?.filter((row) => row.status === "failed" || row.status === "interrupted").length} tone={rows?.some((row) => row.status === "failed" || row.status === "interrupted") ? "danger" : "neutral"} />
      </div>
      <div className="mb-5 grid gap-5 xl:grid-cols-2 [&>*]:min-w-0 [&>*]:mb-0!">
        <TextingReadiness />
        <TelnyxCheck />
      </div>
      <FormError message={error} />
      {rows === undefined ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title="No request is open" body="New texting registrations appear here for Selestial review." />
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => {
            const status = TEXTING_STATUS[row.status] ?? { label: row.status, variant: "outline" as const };
            const tone = row.status === "requested" ? "warning" : row.status === "failed" || row.status === "interrupted" ? "danger" : status.variant === "info" ? "info" : "neutral";
            return (
              <QueueCard key={row.requestId} tone={tone} title={row.company} meta={`${row.phoneNumber}${row.version > 1 ? ` · correction ${row.version - 1}` : ""} · asked ${new Date(row.requestedAt).toLocaleString()}`} status={<Badge variant={status.variant}>{status.label}</Badge>}>
                <div className="grid gap-2 text-sm">
                  {!row.guided ? <p className="text-xs text-warning-foreground">From the older form. It can&apos;t be approved: ask the company to finish Set up business texting.</p> : null}
                  <dl className="grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                    <div>
                      Kind: <span className="text-strong">{row.entityType}</span>
                    </div>
                    <div>
                      Texts sent as: <span className="text-strong">{row.brand.displayName}</span>
                    </div>
                    <div>
                      Legal name: <span className="text-strong">{row.brand.companyName}</span>
                    </div>
                    <div>
                      EIN: <span className="text-strong">{row.taxIdLast4 ? `••-•••${row.taxIdLast4}` : "none (sole proprietor)"}</span>
                    </div>
                    <div>
                      Address:{" "}
                      <span className="text-strong">
                        {row.brand.street}, {row.brand.city}, {row.brand.state} {row.brand.postalCode}
                      </span>
                    </div>
                    <div>
                      Website: <span className="text-strong">{row.brand.website}</span>
                    </div>
                    <div>
                      Support: <span className="text-strong">{row.brand.email} · {row.brand.phone}</span>
                    </div>
                    <div>
                      Registration: <span className="text-strong">{[row.usecase, ...row.subUsecases].filter(Boolean).join(" · ") || "not set"}</span>
                    </div>
                    <div className="sm:col-span-2">
                      Activities: <span className="text-strong">{row.activities.join(", ") || "none"}</span>
                    </div>
                    <div>
                      Asked: <span className="text-strong">{new Date(row.requestedAt).toLocaleString()}</span>
                    </div>
                  </dl>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {(["privacy", "terms", "signup"] as const).map((kind) =>
                      row.links[kind] ? (
                        <a key={kind} href={row.links[kind]!} target="_blank" rel="noreferrer" className="text-brand-300 underline-offset-2 hover:underline">
                          {kind === "signup" ? "Sign-up page" : kind === "terms" ? "Texting terms" : "Privacy policy"}
                        </a>
                      ) : null,
                    )}
                  </div>
                  <p className="rounded-lg bg-muted px-3 py-2 text-xs leading-relaxed text-strong">Consent wording: {row.consentWording}</p>
                  {row.samples.length ? (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-muted-foreground">Sample messages ({row.samples.length})</summary>
                      <ul className="mt-1 grid gap-1">
                        {row.samples.map((sample) => (
                          <li key={sample} className="rounded bg-muted px-2 py-1 text-strong">
                            {sample}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {row.step ? <p className="text-strong">{row.step}</p> : null}
                  {row.needs ? <p className="text-xs text-warning-foreground">Owner asked: {row.needs.words}</p> : null}
                  {row.problem ? <p className="text-destructive-foreground">{row.problem}</p> : null}
                  {row.numberOrderId || row.brandId || row.campaignId || row.diagnostics ? (
                    <p className="font-mono text-[11px] text-muted-foreground">
                      order {row.numberOrderId ?? "none"} · brand {row.brandId ?? "none"} · campaign {row.campaignId ?? "none"}
                      {row.diagnostics ? ` · ${[row.diagnostics.brand, row.diagnostics.campaign, row.diagnostics.order, row.diagnostics.assignment].filter(Boolean).join(" · ")}` : ""}
                    </p>
                  ) : null}
                  {row.setupId ? (
                    <Disclosure title="Evidence, notes and exceptions">
                      <TextingCasePanel setupId={row.setupId} />
                    </Disclosure>
                  ) : null}
                  {row.feesAuthorized ? <RegistrationFee requestId={row.requestId} /> : <p className="text-xs text-muted-foreground">The owner did not authorize fees from the messaging balance for this request.</p>}
                  {row.status === "requested" ? (
                    acting?.id === row.requestId ? (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void run(async () => {
                            if (acting.kind === "reject") await reject({ requestId: row.requestId, note });
                            else await sendBack({ requestId: row.requestId, words: note });
                            setActing(null);
                            setNote("");
                          });
                        }}
                      >
                        <TextInput autoFocus value={note} onChange={(event) => setNote(event.target.value)} placeholder={acting.kind === "reject" ? "Why, in words the owner will read" : "What to change, in words the owner will read"} aria-label={acting.kind === "reject" ? "Why it is turned down" : "What needs to change"} required className="max-w-md" />
                        <Button type="submit" variant={acting.kind === "reject" ? "destructive-outline" : "primary"} size="sm" loading={busy}>
                          {acting.kind === "reject" ? "Turn down" : "Send back"}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setActing(null)}>
                          Never mind
                        </Button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="primary" size="sm" loading={busy} disabled={!row.guided} onClick={() => void run(() => approve({ requestId: row.requestId }))}>
                          Approve and file
                        </Button>
                        {row.guided ? (
                          <Button variant="outline" size="sm" onClick={() => setActing({ id: row.requestId, kind: "back" })}>
                            Ask for a change
                          </Button>
                        ) : null}
                        <Button variant="outline" size="sm" onClick={() => setActing({ id: row.requestId, kind: "reject" })}>
                          Turn down
                        </Button>
                      </div>
                    )
                  ) : row.status === "failed" || row.status === "interrupted" ? (
                    <div>
                      <Button variant="outline" size="sm" loading={busy} onClick={() => void run(() => retry({ requestId: row.requestId }))}>
                        Run again from where it stopped
                      </Button>
                    </div>
                  ) : null}
                </div>
              </QueueCard>
            );
          })}
        </div>
      )}
    </>
  );
}

const CHECK_STATE: Record<string, { label: string; variant: "success" | "warning" | "error" | "outline" }> = {
  passed: { label: "Passed", variant: "success" },
  warning: { label: "Check", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  skipped: { label: "Skipped", variant: "outline" },
};

/**
 * Whether the live Telnyx account can take a registration: the key, the messaging profile, callbacks, number
 * search, and a mock brand and campaign filed through the real submission code and then deleted. Nothing goes
 * to the carriers and no number is bought.
 */
function TelnyxCheck() {
  const checks = useQuery(api.telnyxCheck.latest, {});
  const start = useMutation(api.telnyxCheck.run);
  const { busy, error, run } = useRun();
  const last = checks?.[0];
  return (
    <Panel className="mb-4">
      <div className="grid gap-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold text-strong">Telnyx check</p>
            <p className="text-xs text-muted-foreground">Runs on the live backend with production&apos;s key. Files a mock brand and campaign through the real submission code, then deletes them. Nothing goes to the carriers; no number is bought.</p>
          </div>
          <Button variant="outline" size="sm" loading={busy || last?.status === "running"} onClick={() => void run(() => start({}))}>
            Run Telnyx check
          </Button>
        </div>
        <FormError message={error} />
        {last ? (
          <div className="grid gap-1.5">
            <p className="text-xs text-muted-foreground">
              {last.status === "running" ? "Running" : last.status === "passed" ? "Passed" : "Failed"} · started {new Date(last.startedAt).toLocaleString()}
            </p>
            <ul className="grid gap-1.5">
              {last.steps.map((row, i) => (
                <li key={`${row.key}-${i}`} className="flex flex-wrap items-start gap-2 text-xs">
                  <Badge variant={CHECK_STATE[row.state].variant} size="sm">
                    {CHECK_STATE[row.state].label}
                  </Badge>
                  <span className="font-medium text-strong">{row.label}</span>
                  <span className="min-w-0 flex-1 text-muted-foreground">{row.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const amountCents = (text: string) => (/^\d+(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text.trim()) * 100) : null);

/** A carrier registration fee, entered at the amount the registry billed. Taken from the company's messaging balance under the Owner's authorization, once per key. */
function RegistrationFee({ requestId }: { requestId: Id<"textingRequests"> }) {
  const charge = useMutation(api.texting.chargeRegistrationFee);
  const { busy, error, run } = useRun();
  const [amount, setAmount] = useState("");
  const [what, setWhat] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const cents = amountCents(amount);
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-lg border border-border px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!cents) return;
        void run(async () => {
          await charge({ requestId, cents, description: what, key: `${what.trim().toLowerCase()}:${cents}` });
          setDone(`Charged ${dollars(cents)} for ${what.trim()}.`);
          setAmount("");
          setWhat("");
        });
      }}
    >
      <p className="w-full text-xs text-muted-foreground">Registration fee at actual cost, as the carrier registry billed it. The same fee entered twice is charged once.</p>
      <TextInput value={what} onChange={(event) => setWhat(event.target.value)} placeholder="What it is, e.g. Campaign vetting" aria-label="What the fee is" required className="max-w-xs" />
      <NumberField value={amount} onChange={(text) => setAmount(text)} placeholder="15.00" aria-label="Amount in dollars" required className="w-24" precision={2} />
      <Button type="submit" size="sm" variant="outline" loading={busy} disabled={!cents}>
        Charge fee
      </Button>
      {done ? <span className="text-xs text-success-foreground">{done}</span> : null}
      <FormError message={error} />
    </form>
  );
}

// ── Messaging money that needs a person ─────────────────────────────────────────────────────────

const ATTENTION_LABEL: Record<string, string> = { overdraft_floor: "Balance at the overdraft floor", inbound_spike: "Burst of incoming texts" };

/**
 * Companies whose messaging money needs a Selestial person: a balance incoming texts took to the floor, or an
 * unusual burst of incoming texts. Staff look for abuse, contact the Owner, credit the balance if it was not
 * the company's doing, and close the item with what they did. A number is never released for a low balance.
 */
export function MessagingAttention() {
  const rows = useQuery(api.messagingFunds.attention, {});
  return (
    <>
      <PageHeader eyebrow="Messaging" title="Messaging money" lead="Balances incoming texts took to the overdraft floor, and bursts of incoming texts that may be abuse. Incoming texts and opt-outs keep working for these companies; a number is never released for a low balance." />
      {rows === undefined ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing needs a look" body="No balance is at the overdraft floor and no burst of incoming texts is open." />
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => (
            <AttentionItem key={row.id} row={row} />
          ))}
        </div>
      )}
    </>
  );
}

type AttentionRow = NonNullable<ReturnType<typeof useQuery<typeof api.messagingFunds.attention>>>[number];

function AttentionItem({ row }: { row: AttentionRow }) {
  const resolve = useMutation(api.messagingFunds.resolveAttention);
  const credit = useMutation(api.messagingFunds.supportCredit);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const cents = amountCents(amount);
  const balance = row.balance === null ? "not known" : `${row.balance < 0 ? "-" : ""}$${(Math.abs(row.balance) / 10_000).toFixed(2)}`;
  return (
    <QueueCard tone={row.kind === "overdraft_floor" ? "danger" : "warning"} title={row.company} meta={new Date(row.at).toLocaleString()} status={<Badge variant={row.kind === "overdraft_floor" ? "error" : "warning"}>{ATTENTION_LABEL[row.kind] ?? row.kind}</Badge>}>
      <div className="grid gap-3 text-sm">
        <p className="text-strong">{row.detail}</p>
        <dl className="flex flex-wrap gap-6">
          <Detail label="Balance now">
            <span className={cn("font-heading text-lg tabular-nums", row.balance !== null && row.balance < 0 ? "text-destructive-foreground" : "")}>{balance}</span>
          </Detail>
        </dl>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              if (cents) await credit({ companyId: row.companyId, cents, reason: note, key: `attention:${row.id}` });
              await resolve({ id: row.id, note: cents ? `${note} (credited ${dollars(cents)})` : note });
            });
          }}
        >
          <TextInput value={note} onChange={(event) => setNote(event.target.value)} placeholder="What was done, e.g. Spoke to the Owner; spam blocked" aria-label="What was done" required className="max-w-md" />
          <NumberField value={amount} onChange={(text) => setAmount(text)} placeholder="Credit $ (optional)" aria-label="Credit in dollars, optional" className="w-36" precision={2} />
          <Button type="submit" size="sm" variant="outline" loading={busy}>
            {cents ? `Credit ${dollars(cents)} and close` : "Close"}
          </Button>
        </form>
        <FormError message={error} />
      </div>
    </QueueCard>
  );
}

// ── Unpaid plans (convex/billingLock.ts) ─────────────────────────────────────────────────────────

/** Accounts locked for an unpaid plan, with when each one's systems stop. Staff with billing adjustments can lift one. */
export function UnpaidPlans() {
  const rows = useQuery(api.billingLock.lockedAccounts, {});
  return (
    <>
      <PageHeader eyebrow="Revenue & growth" title="Unpaid plans" lead="Companies whose Selestial plan payment is still unpaid 7 days after it first failed. Their team can't open the workspace; their agents and integrations keep running for 7 more days, then stop. Customers' booking pages and links always keep working. Paying the past-due amount reopens everything at once. Selestial never cancels an unpaid plan by itself. Lift a lock only when it was paid another way or locked by mistake." />
      {rows && rows.length > 0 ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatTile label="Locked accounts" value={rows.length} tone="warning" />
          <StatTile label="Unpaid in total" value={dollars(rows.reduce((sum, row) => sum + row.amountCents, 0))} />
          <StatTile label="Systems stopped" value={rows.filter((row) => row.stopped).length} tone="danger" />
        </div>
      ) : null}
      {rows === undefined ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title="No account is locked" body="Every Selestial plan payment has gone through." />
      ) : (
        <div className="grid gap-3">
          {[...rows].sort((a, b) => a.stopAt - b.stopAt).map((row) => (
            <UnpaidItem key={row.id} row={row} />
          ))}
        </div>
      )}
    </>
  );
}

type UnpaidRow = NonNullable<ReturnType<typeof useQuery<typeof api.billingLock.lockedAccounts>>>[number];

function UnpaidItem({ row }: { row: UnpaidRow }) {
  const lift = useMutation(api.billingLock.lift);
  const cancel = useMutation(api.billingLock.cancelForNonPayment);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const now = useNow();
  // A bank payment is settling: the workspace is open, the countdown waits, and nothing is canceled until it ends.
  const settling = row.processingSince !== null;
  const daysLeft = !settling && !row.stopped && now ? Math.max(0, Math.ceil((row.stopAt - now) / 86_400_000)) : null;
  return (
    <QueueCard
      tone={row.stopped || (daysLeft !== null && daysLeft <= 2) ? "danger" : "warning"}
      title={row.company}
      meta={`Locked ${new Date(row.lockedAt).toLocaleDateString()}`}
      status={settling ? <Badge variant="info">Bank payment settling</Badge> : row.stopped ? <Badge variant="error">Systems stopped</Badge> : daysLeft !== null ? <Badge variant={daysLeft <= 2 ? "error" : "warning"}>{daysLeft} day{daysLeft === 1 ? "" : "s"} until systems stop</Badge> : null}
    >
      <div className="grid gap-3 text-sm">
        <dl className="flex flex-wrap gap-6">
          <Detail label="Unpaid">
            <span className="font-heading text-lg tabular-nums">{dollars(row.amountCents)}</span>
          </Detail>
          <Detail label="Failed attempts">
            <span className="font-heading text-lg tabular-nums">{row.attempts}</span>
          </Detail>
        </dl>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => lift({ id: row.id, note }));
          }}
        >
          <TextInput value={note} onChange={(event) => setNote(event.target.value)} placeholder="Why, e.g. Paid by bank transfer on 3/2" aria-label="Why the lock is lifted" required className="max-w-md" />
          <Button type="submit" size="sm" variant="outline" loading={busy}>
            Lift lock
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            loading={busy}
            disabled={settling || note.trim().length < 10}
            onClick={() => {
              if (window.confirm(`Cancel ${row.company}'s plan for non-payment? Their workspace closes until they choose a plan again, and the 90-day deletion clock starts.`)) void run(() => cancel({ id: row.id, note }));
            }}
          >
            Cancel plan for non-payment
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          {settling
            ? `They paid by bank on ${new Date(row.processingSince!).toLocaleDateString()} and it's still settling, so their workspace is open and the plan can't be canceled. If the bank returns it, the account locks again.`
            : "Selestial never cancels an unpaid plan by itself. Cancel only when the company has gone and you have said why above."}
        </p>
        <FormError message={error ?? (settling ? null : row.cancelProblem)} />
      </div>
    </QueueCard>
  );
}

// ── Early access to coming-soon agents ──────────────────────────────────────────────────────────────

const AGENT_LABEL: Record<string, string> = { marketing: "Marketing", quality: "Quality", "customer-care": "Care", "team-coordinator": "Team Coordinator" };
const REQUEST_STATUS: Record<string, { label: string; variant: "info" | "success" | "outline" }> = {
  requested: { label: "Asked", variant: "info" },
  invited: { label: "Invited", variant: "success" },
  declined: { label: "Not this time", variant: "outline" },
};

/** Companies asking to try an agent before it is released, with what they'd use it for. Staff choose who tries it first. */
export function AgentRequests() {
  const rows = useQuery(api.agentAccess.requests, {});
  const answer = useMutation(api.agentAccess.answer);
  const { busy, error, run } = useRun();
  return (
    <>
      <PageHeader eyebrow="Revenue & growth" title="Agent requests" lead="Companies asking for early access to an agent that isn't released yet, and what they'd use it for. Marking a company invited records the decision; it doesn't turn the agent on." />
      {rows && rows.length > 0 ? (
        <div className="mb-5 flex flex-wrap gap-2">
          {Object.entries(
            rows.reduce<Record<string, number>>((tally, row) => ((tally[row.agent] = (tally[row.agent] ?? 0) + 1), tally), {}),
          ).map(([agent, total]) => (
            <span key={agent} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm text-strong">
              {AGENT_LABEL[agent] ?? agent}
              <span className="rounded-full bg-brand-500/10 px-2 text-xs font-semibold text-brand-300 tabular-nums">{total}</span>
            </span>
          ))}
        </div>
      ) : null}
      <FormError message={error} />
      {rows === undefined ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState title="No requests yet" body="When a company asks to try an agent before release, it shows here." />
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => {
            const status = REQUEST_STATUS[row.status] ?? { label: row.status, variant: "outline" as const };
            return (
              <QueueCard
                key={row.id}
                tone={row.status === "requested" ? "brand" : row.status === "invited" ? "success" : "neutral"}
                title={row.company}
                meta={`${AGENT_LABEL[row.agent] ?? row.agent} · ${row.people} ${row.people === 1 ? "person" : "people"} · ${row.plan ? `on ${planName(row.plan) ?? row.plan}` : "no plan"}`}
                status={<Badge variant={status.variant}>{status.label}</Badge>}
              >
                <div className="grid gap-2 text-sm">
                  {row.uses.length ? <p className="text-strong">Would use it for: {row.uses.join(" · ")}</p> : null}
                  {row.notes.map((note, index) => (
                    <p key={index} className="rounded-lg bg-muted px-3 py-2 text-xs text-strong">
                      {note}
                    </p>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    First asked {new Date(row.firstAt).toLocaleDateString()} · last {new Date(row.lastAt).toLocaleDateString()}
                    {row.staffNote ? ` · ${row.staffNote}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {row.status !== "invited" ? (
                      <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => answer({ id: row.id, status: "invited" }))}>
                        Invite to try it early
                      </Button>
                    ) : null}
                    {row.status !== "declined" ? (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => answer({ id: row.id, status: "declined" }))}>
                        Not this time
                      </Button>
                    ) : null}
                    {row.status !== "requested" ? (
                      <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => answer({ id: row.id, status: "requested" }))}>
                        Undo
                      </Button>
                    ) : null}
                  </div>
                </div>
              </QueueCard>
            );
          })}
        </div>
      )}
    </>
  );
}
