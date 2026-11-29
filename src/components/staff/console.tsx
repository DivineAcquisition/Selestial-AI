"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Modal } from "@/components/app/modal";
import { missingSetup } from "@/components/app/not-set-up";
import { PageHeader, Panel } from "@/components/app/shell";
import { UserMenu } from "@/components/auth/user-menu";
import { LogoMark } from "@/components/brand/logo";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenWorkspaceDialog } from "@/components/staff/operations";
import { AUTH, withNext } from "@/lib/auth/routes";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Checkbox, Select } from "@/components/ui/selection";
import { Disclosure, EmailInput, NumberField } from "@/components/ui/fields";
import { TextingCasePanel, TextingReadiness } from "@/components/staff/texting-case";
import { CompanyDeletionPanel } from "@/components/staff/company-deletion";

/**
 * Selestial's own staff console: the public request queues, the trust records the public pages are
 * built from, carrier registrations, and who is staff. Separate from any company workspace. Every read
 * and write is checked again on the server (staffQuery, staffMutation); this gate only decides what to
 * draw, and to anyone who is not staff it looks like a page that does not exist.
 */
export function StaffGate({ children }: { children: React.ReactNode }) {
  // A deployment with no sign-in or record (a preview without settings) has no providers to ask.
  if (missingSetup().length > 0) return <NotFound />;
  return <StaffCheck>{children}</StaffCheck>;
}

function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/50 p-6">
      <p className="text-base font-semibold text-strong">Not found.</p>
    </main>
  );
}

/**
 * Signed out: off to sign-in, which remembers the page. On the staff host the sign-in page lives on the
 * workspace host, and the person comes back here afterwards (src/lib/hosts.ts).
 */
function ToSignIn() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    router.replace(withNext(AUTH.login, pathname));
  }, [pathname, router]);
  return null;
}

function StaffCheck({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isLoaded, isSignedIn } = useAuth();
  const me = useQuery(api.staff.me, isAuthenticated ? {} : "skip");
  if (isLoaded && !isSignedIn) return <ToSignIn />;
  if (isLoading || !isLoaded || (isAuthenticated && me === undefined)) {
    return (
      <div className="mx-auto max-w-6xl p-6" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="mt-6 h-64 w-full rounded-2xl" />
      </div>
    );
  }
  if (!me) return <NotFound />;
  return <StaffShell role={me.role}>{children}</StaffShell>;
}

const NAV = [
  { href: "/staff/operations", label: "Operations" },
  { href: "/staff", label: "Requests" },
  { href: "/staff/trust", label: "Trust records" },
  { href: "/staff/companies", label: "Companies" },
  { href: "/staff/setup", label: "Setup funnel" },
  { href: "/staff/tutorials", label: "Tutorials" },
  { href: "/staff/selection", label: "Selection system" },
  { href: "/staff/fields", label: "Form fields" },
  { href: "/staff/texting", label: "Texting" },
  { href: "/staff/texting-config", label: "Texting forms" },
  { href: "/staff/sms", label: "Texting operations" },
  { href: "/staff/messaging", label: "Messaging money" },
  { href: "/staff/unpaid", label: "Unpaid plans" },
  { href: "/staff/tracking", label: "Tracking" },
  { href: "/staff/agent-requests", label: "Agent requests" },
  { href: "/staff/people", label: "Staff" },
  { href: "/staff/ai", label: "AI models" },
];

function StaffShell({ role, children }: { role: "admin" | "support" | "reviewer"; children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="min-h-dvh bg-muted/50">
      <header className="sticky top-0 z-header border-b border-border bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 sm:px-6">
          <Link href="/staff/operations" className="flex items-center gap-2 font-heading text-base text-strong">
            <LogoMark className="size-7" />
            Selestial staff
          </Link>
          <Badge variant={role === "admin" ? "info" : "outline"}>{role === "admin" ? "Admin" : role === "support" ? "Support" : "Reviewer"}</Badge>
          <nav aria-label="Staff" className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {NAV.map((item) => {
              const active = item.href === "/staff" ? pathname === "/staff" || pathname.startsWith("/staff/requests") : pathname.startsWith(item.href);
              return (
                <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={cn("rounded-lg px-3 py-1.5 text-sm whitespace-nowrap", active ? "bg-brand-500/10 font-semibold text-brand-700" : "text-muted-foreground hover:text-strong")}>
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto">
            <UserMenu />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}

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

export function RequestQueue() {
  const [kind, setKind] = useState<"" | "privacy" | "vulnerability" | "security_review">("");
  const [status, setStatus] = useState("");
  const rows = useQuery(api.requests.queue, { ...(kind ? { kind } : {}), ...(status ? { status: status as keyof typeof STATUS_LABEL & never } : {}) });
  return (
    <>
      <PageHeader title="Requests" lead="Privacy requests, vulnerability reports and security questions from the public site. Each one was saved before anyone was told." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label="Kind" className="w-48">
          <Select value={kind} onValueChange={(next) => setKind((next ?? "") as typeof kind)} options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value: value, label: label }))} emptyLabel="All kinds" placeholder="All kinds" />
        </Field>
        <Field label="Status" className="w-56">
          <Select value={status} onValueChange={(next) => setStatus(next ?? "")} options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value: value, label: label }))} emptyLabel="Any status" placeholder="Any status" />
        </Field>
      </div>
      <Panel flush>
        {rows === undefined ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">Nothing here.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/staff/requests/${row.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-overlay/[0.03] sm:px-5">
                  <span className="font-mono text-xs text-muted-foreground">{row.reference}</span>
                  <span className="text-sm font-medium text-strong">
                    {KIND_LABEL[row.kind]}
                    {row.subtype ? ` · ${SUBTYPE_LABEL[row.subtype] ?? row.subtype}` : ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{row.requester.email}</span>
                  <span className="text-xs text-muted-foreground">{when(row.receivedAt)}</span>
                  {statusBadge(row.status)}
                </Link>
              </li>
            ))}
          </ul>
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
      <Link href="/staff" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-strong">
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
      <PageHeader title="Trust records" lead="What the public pages say about Selestial. Only rows marked verified and public are shown on the site. Every change needs a note and is logged with before and after." />
      {!data.seeded ? <p className="mb-4 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm text-strong">The record has not been seeded, so the site shows the built-in starting facts.</p> : null}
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

export function Companies() {
  const [search, setSearch] = useState("");
  const found = useQuery(api.requests.findCompanies, { search });
  const [picked, setPicked] = useState<{ id: Id<"companies">; name: string; plan: "operate" | "expand" | "recruiter" | "growth" | "scale" } | null>(null);
  return (
    <>
      <PageHeader title="Companies" lead="Confirm a carrier registration after checking it with the texting provider, suspend a company's sending, or open its workspace in an Admin Support Session. Outside a session, staff see names only." />
      <Panel>
        <Field label="Find a company">
          <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Two letters or more" />
        </Field>
        <ul className="mt-2 grid gap-1">
          {(found ?? []).map((company) => (
            <li key={company.id}>
              <button type="button" onClick={() => setPicked(company)} className={cn("w-full rounded-lg border px-3 py-2 text-left text-sm", picked?.id === company.id ? "border-brand-500/50 bg-brand-500/5" : "border-border")}>
                {company.name}
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      {picked ? <CompanyActions key={picked.id} company={picked} /> : null}
    </>
  );
}

function CompanyActions({ company }: { company: { id: Id<"companies">; name: string; plan: "operate" | "expand" | "recruiter" | "growth" | "scale" } }) {
  const setRegistration = useMutation(api.compliance.setRegistration);
  const setSuspended = useMutation(api.compliance.setSuspended);
  const { busy, error, run } = useRun();
  const [status, setStatus] = useState<"approved" | "rejected" | "submitted" | "not_started">("approved");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  return (
    <Panel title={company.name} className="mt-5" action={<Button size="sm" variant="primary" onClick={() => setOpening(true)}>Open company workspace</Button>}>
      <OpenWorkspaceDialog open={opening} onClose={() => setOpening(false)} company={{ id: company.id, name: company.name }} />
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
      <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
        <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => void run(async () => (await setSuspended({ companyId: company.id, suspended: true, note }), setDone("Sending suspended.")))}>
          Suspend sending
        </Button>
        <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => void run(async () => (await setSuspended({ companyId: company.id, suspended: false, note }), setDone("Sending resumed.")))}>
          Lift suspension
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          Emergency suspension (needs the Emergency suspension capability and a note above): every outbound text and email for this company, from people and agents, is refused at the moment it would go, until lifted. Incoming texts are still received and opt-outs (STOP) are still recorded and honored, but their confirmation replies aren&rsquo;t sent while suspended. Delivery reports and billing keep working. A message the provider already accepted can&rsquo;t be recalled. Lifting it releases nothing that was refused.
        </p>
      </div>
      <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
        Plan: {company.plan === "operate" ? "Operate" : company.plan === "expand" ? "Expand" : "none verified"}. Plans are bought and changed through Autumn, never set here.
      </p>
      {done ? <p role="status" className="mt-2 text-sm text-success-foreground">{done}</p> : null}
      <FormError message={error} />
    </Panel>
  );
}

// ── Staff ─────────────────────────────────────────────────────────────────────────────────────────

type StaffRole = "admin" | "support" | "reviewer";
const ROLE_NAME: Record<StaffRole, string> = { admin: "Admin", support: "Support", reviewer: "Reviewer" };
const SENSITIVE = ["communications.send", "billing.adjust", "records.destroy"] as const;
const CAPABILITY_NAME: Record<string, string> = {
  "workspace.view": "View workspaces",
  "records.edit": "Edit records",
  "agents.recover": "Recover agent work",
  "communications.send": "Communication actions",
  "billing.adjust": "Billing adjustments",
  "records.destroy": "Destructive actions",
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
      <PageHeader title="Staff" lead="Selestial people who handle requests, trust records and operations. Admins and Support can open a company's workspace only in an Admin Support Session; sensitive capabilities are granted to each person." />
      <Panel>
        {people === undefined ? (
          <Skeleton className="h-24" />
        ) : (
          <ul className="grid gap-1.5">
            {people.map((person) => (
              <li key={person.id} className="grid gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium text-strong">{person.name}</span> <span className="text-muted-foreground">{person.email}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {admin && person.email !== me?.email ? (
                      <Select value={person.role} onValueChange={(next) => void run(() => setRole({ staffId: person.id, role: (next ?? "") as StaffRole }))} options={[{ value: "reviewer", label: "Reviewer" }, { value: "support", label: "Support" }, { value: "admin", label: "Admin" }]} className="h-8 w-32 py-0 text-xs" aria-label={`Role for ${person.name}`} />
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
                <div className="flex flex-wrap items-center gap-1.5">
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
            className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-4"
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
              <Select value={form.role} onValueChange={(next) => setForm({ ...form, role: (next ?? "") as StaffRole })} options={[{ value: "reviewer", label: "Reviewer" }, { value: "support", label: "Support" }, { value: "admin", label: "Admin" }]} />
            </Field>
            <div className="sm:col-span-4">
              <Button type="submit" size="sm" loading={busy}>
                Add to staff
              </Button>
            </div>
          </form>
        ) : null}
        <FormError message={error} />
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
      <PageHeader title="Texting" lead="Selestial review for business texting. Each company registers in its own name, with its own privacy policy and texting terms. Approving files the registration with the carriers; the number is bought only after they approve." />
      <TextingReadiness />
      <TelnyxCheck />
      <FormError message={error} />
      {rows === undefined ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">No request is open.</p>
        </Panel>
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => {
            const status = TEXTING_STATUS[row.status] ?? { label: row.status, variant: "outline" as const };
            return (
              <Panel key={row.requestId}>
                <div className="grid gap-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p>
                      <span className="font-semibold text-strong">{row.company}</span>
                      <span className="text-muted-foreground"> · {row.phoneNumber}</span>
                      {row.version > 1 ? <span className="text-muted-foreground"> · correction {row.version - 1}</span> : null}
                    </p>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </div>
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
              </Panel>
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
      <PageHeader title="Messaging money" lead="Balances incoming texts took to the overdraft floor, and bursts of incoming texts that may be abuse. Incoming texts and opt-outs keep working for these companies; a number is never released for a low balance." />
      {rows === undefined ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing needs a look.</p>
        </Panel>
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
    <Panel>
      <div className="grid gap-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-semibold text-strong">{row.company}</span>
            <span className="text-muted-foreground"> · {new Date(row.at).toLocaleString()}</span>
          </p>
          <Badge variant={row.kind === "overdraft_floor" ? "error" : "warning"}>{ATTENTION_LABEL[row.kind] ?? row.kind}</Badge>
        </div>
        <p className="text-strong">{row.detail}</p>
        <p className="text-xs text-muted-foreground">Balance now: {balance}</p>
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
    </Panel>
  );
}

// ── Unpaid plans (convex/billingLock.ts) ─────────────────────────────────────────────────────────

/** Accounts locked after two failed plan payments, with when each is canceled. Staff with billing adjustments can lift one. */
export function UnpaidPlans() {
  const rows = useQuery(api.billingLock.lockedAccounts, {});
  return (
    <>
      <PageHeader title="Unpaid plans" lead="Companies whose Selestial plan payment failed twice. Their team can't open the workspace and their agents are paused; their customers' booking pages and links keep working. Paying reopens it at once; after 30 days locked the plan is canceled. Lift a lock only when it was paid another way or locked by mistake." />
      {rows === undefined ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">No account is locked for an unpaid plan.</p>
        </Panel>
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => (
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
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const now = useNow();
  const daysLeft = now ? Math.max(0, Math.ceil((row.cancelAt - now) / 86_400_000)) : null;
  return (
    <Panel>
      <div className="grid gap-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-semibold text-strong">{row.company}</span>
            <span className="text-muted-foreground"> · locked {new Date(row.lockedAt).toLocaleDateString()}</span>
          </p>
          {daysLeft !== null ? <Badge variant={daysLeft <= 7 ? "error" : "warning"}>{daysLeft} day{daysLeft === 1 ? "" : "s"} to cancellation</Badge> : null}
        </div>
        <p className="text-strong">
          {dollars(row.amountCents)} unpaid after {row.attempts} failed attempts{row.reminded ? " · 7-day reminder sent" : ""}
        </p>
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
        </form>
        <FormError message={error} />
      </div>
    </Panel>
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
      <PageHeader title="Agent requests" lead="Companies asking for early access to an agent that isn't released yet, and what they'd use it for. Marking a company invited records the decision; it doesn't turn the agent on." />
      <FormError message={error} />
      {rows === undefined ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">No requests yet.</p>
        </Panel>
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => {
            const status = REQUEST_STATUS[row.status] ?? { label: row.status, variant: "outline" as const };
            return (
              <Panel key={row.id}>
                <div className="grid gap-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p>
                      <span className="font-semibold text-strong">{row.company}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {AGENT_LABEL[row.agent] ?? row.agent} · {row.people} {row.people === 1 ? "person" : "people"} · {row.plan ? `on ${row.plan === "expand" ? "Expand" : "Operate"}` : "no plan"}
                      </span>
                    </p>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </div>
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
              </Panel>
            );
          })}
        </div>
      )}
    </>
  );
}
