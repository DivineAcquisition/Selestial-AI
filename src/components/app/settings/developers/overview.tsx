"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OwnerOnly } from "@/components/app/settings/billing";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { Building2, CheckCircle2, Clock, HandshakeIcon as Handshake, Info, Lock, Plug, Plus, ShieldCheck, Unplug } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { CheckboxRow, RadioGroup } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import { DeveloperTabs, DocsLink, Figure, formatDay, formatWhen, LastUsed, PermissionSummary, StatusDot } from "./shared";

type Overview = FunctionReturnType<typeof api.developer.overview>;
type Connection = Overview["connections"][number];
type ScopeRow = Overview["scopes"][number];

/**
 * Settings › Developer access › Overview. Before access: what the API is for, that it is by invitation, and the
 * request (which goes to Selestial as a Help & Support request). After: the company's connections, what each can
 * access, and how to add, change or revoke one.
 */
function OverviewInner() {
  const { companyId, role, timezone } = useCompany();
  const data = useQuery(api.developer.overview, role === "owner" ? { companyId } : "skip");
  if (role !== "owner") return <OwnerOnly what="Developer access" />;
  if (data === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  const granted = data.access?.status === "granted";
  return (
    <div className="grid gap-5">
      {granted ? <GrantedSummary data={data} /> : <Invitation data={data} />}
      {granted || data.connections.length > 0 ? <Connections data={data} timezone={timezone} granted={granted} /> : null}
      <Boundaries />
    </div>
  );
}

// ── Before access ────────────────────────────────────────────────────────────────────────────────

const KINDS = [
  { value: "own", label: "Our own team or developer", description: "Someone who works for the company builds and runs it." },
  { value: "partner", label: "An integration partner or agency", description: "A company that builds websites or integrations for cleaning businesses." },
  { value: "both", label: "Both", description: "Our developer and a partner." },
] as const;

function Invitation({ data }: { data: Overview }) {
  const { companyId, timezone } = useCompany();
  const request = useMutation(api.developer.requestAccess);
  const [useCase, setUseCase] = useState("");
  const [kind, setKind] = useState<"own" | "partner" | "both">("own");
  const [partnerName, setPartnerName] = useState("");
  const [sent, setSent] = useState<{ reference: string | null } | null>(null);
  const { busy, error, run } = useRun();
  const access = data.access;
  const paid = data.plan !== null;
  const status = access?.status ?? null;
  const reference = sent?.reference ?? access?.supportReference ?? null;

  return (
    <>
      <Panel title="Developer access is by invitation">
        <div className="grid gap-4 text-sm">
          <p className="max-w-2xl text-strong">
            The Selestial API lets your website, careers page or an integration partner send new inquiries and job applications straight to your AI team, check their status, and hear about changes by webhook. Selestial is opening it to a small number of companies and partners first. It&rsquo;s included in paid plans, within usage limits.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            <li className="flex items-start gap-2">
              <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
              <span>A quote form on your website sends inquiries to Sales{data.planCovers.inquiries ? "" : " (your plan doesn't include Sales)"}.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
              <span>A careers page sends applications to Recruiter{data.planCovers.applications ? "" : " (your plan doesn't include Recruiter)"}.</span>
            </li>
          </ul>
          {status === "requested" || sent ? (
            <div role="status" className="flex flex-wrap items-start gap-3 rounded-xl border border-brand-500/25 bg-brand-500/5 p-4">
              <Clock aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-600" />
              <div className="grid gap-1">
                <p className="font-medium text-strong">Your request is with Selestial.</p>
                <p className="text-muted-foreground">
                  {access?.requestedAt ? `Sent ${formatWhen(access.requestedAt, timezone)}. ` : ""}
                  We&rsquo;ll reply by email and in{" "}
                  <Link href="/app/help" className="font-medium text-brand-600 underline-offset-4 hover:underline">
                    Help &amp; Support
                  </Link>
                  {reference ? <>, under request {reference}</> : null}. This page changes as soon as access is turned on.
                </p>
              </div>
            </div>
          ) : status === "suspended" ? (
            <div role="status" className="flex items-start gap-3 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-4">
              <Lock aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-300" />
              <div className="grid gap-1">
                <p className="font-medium text-strong">Selestial has paused developer access for this company.</p>
                <p className="text-muted-foreground">
                  Nothing sent through the API is accepted and no webhooks go out until it&rsquo;s turned back on.{access?.reason ? ` Reason: ${access.reason}` : ""} Contact Selestial through{" "}
                  <Link href="/app/help" className="font-medium text-brand-600 underline-offset-4 hover:underline">
                    Help &amp; Support
                  </Link>
                  .
                </p>
              </div>
            </div>
          ) : (
            <>
              {status === "declined" || status === "revoked" ? (
                <p role="status" className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {status === "declined" ? "Selestial didn't open access this time" : "Selestial ended developer access"}
                    {access?.decidedAt ? ` on ${formatDay(access.decidedAt, timezone)}` : ""}.{access?.reason ? ` ${access.reason}` : ""} You can ask again.
                  </span>
                </p>
              ) : null}
              {!paid ? (
                <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span>
                    The API is included in paid plans. You can ask now; it can be used once the company is on a paid plan in{" "}
                    <Link href="/app/settings/billing" className="font-medium text-brand-600 underline-offset-4 hover:underline">
                      Plan &amp; usage
                    </Link>
                    .
                  </span>
                </p>
              ) : null}
              <form
                className="grid max-w-2xl gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    const answer = await request({ companyId, useCase, kind, ...(kind !== "own" && partnerName.trim() ? { partnerName } : {}) });
                    setSent(answer);
                  });
                }}
              >
                <Field label="What would you like to connect?" hint="For example: our website's quote form, our careers page, or the partner who runs our website." required>
                  <TextArea value={useCase} onChange={(event) => setUseCase(event.target.value)} maxLength={1000} rows={3} />
                </Field>
                <div className="grid gap-1.5 text-sm">
                  <p id="developer-kind" className="font-medium text-strong">
                    Who will build it?
                  </p>
                  <RadioGroup aria-labelledby="developer-kind" value={kind} onValueChange={(next) => setKind(next)} options={KINDS} />
                </div>
                {kind !== "own" ? (
                  <Field label="The partner's name" hint="If you know it. Partners connect to each company separately, with that company's own approval.">
                    <TextInput value={partnerName} onChange={(event) => setPartnerName(event.target.value)} maxLength={120} />
                  </Field>
                ) : null}
                <FormError message={error} />
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" variant="primary" loading={busy}>
                    Request developer access
                  </Button>
                  <span className="text-xs text-muted-foreground">It goes to Selestial&rsquo;s team as a Help &amp; Support request.</span>
                </div>
              </form>
            </>
          )}
        </div>
      </Panel>
    </>
  );
}

// ── After access ─────────────────────────────────────────────────────────────────────────────────

function GrantedSummary({ data }: { data: Overview }) {
  return (
    <Panel title="Developer access is on" action={<StatusDot tone={data.locked || !data.plan ? "attention" : "good"}>{data.locked ? "Paused: plan unpaid" : data.plan ? "Active" : "Paused: no paid plan"}</StatusDot>}>
      <div className="grid gap-4">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label="Requests in the last 24 hours" value={data.today.requests} />
          <Figure label="Records accepted" value={data.today.accepted} />
          <Figure label="Requests refused" value={data.today.refused} hint={data.today.refused ? "See Usage & logs for why." : undefined} tone={data.today.refused ? "attention" : undefined} />
          <Figure label="Failed webhook deliveries, 7 days" value={data.failedDeliveries} tone={data.failedDeliveries ? "attention" : undefined} />
        </dl>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl bg-muted/60 p-3">
            <p className="text-xs font-medium text-muted-foreground">What your plan includes</p>
            <p className="mt-1 text-strong">
              Inquiries: {data.planCovers.inquiries ? "included" : "not included"} · Applications: {data.planCovers.applications ? "included" : "not included"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">The API never adds an agent your plan doesn&rsquo;t have.</p>
          </div>
          <div className="rounded-xl bg-muted/60 p-3">
            <p className="text-xs font-medium text-muted-foreground">Starting limits (proposed, may change during the pilot)</p>
            <p className="mt-1 text-strong">
              {data.limits.requestsPerMinute} requests a minute per key · {data.limits.liveWritesPerDay} live submissions a day
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Counted apart from AI, email and texting usage. Nothing extra is charged.</p>
          </div>
        </div>
        {data.apiBase ? (
          <p className="text-sm text-muted-foreground">
            API address: <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-strong">{data.apiBase}</code>
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

function Connections({ data, timezone, granted }: { data: Overview; timezone: string; granted: boolean }) {
  const [adding, setAdding] = useState<"direct" | "partner" | null>(null);
  const active = data.connections.filter((row) => row.status === "active");
  const revoked = data.connections.filter((row) => row.status === "revoked");
  return (
    <Panel
      title="Connections"
      action={
        granted ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setAdding("partner")}>
              <Handshake aria-hidden className="size-4" /> Connect a partner
            </Button>
            <Button size="sm" variant="primary" onClick={() => setAdding("direct")}>
              <Plus aria-hidden className="size-4" /> Add a connection
            </Button>
          </div>
        ) : null
      }
    >
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
        A connection is one thing that talks to Selestial for you: your website, your careers page, or a partner. Each has its own permissions and keys, and you can revoke one without touching the others.
      </p>
      {active.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
          <Plug aria-hidden className="mx-auto mb-2 size-6 text-brand-600" />
          No connections yet. Add one for your own website, or connect a partner with the code they gave you.
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {active.map((connection) => (
            <ConnectionCard key={connection.id} connection={connection} scopes={data.scopes} timezone={timezone} />
          ))}
        </ul>
      )}
      {revoked.length ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer rounded font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Revoked connections ({revoked.length})</summary>
          <ul className="mt-2 grid gap-1.5">
            {revoked.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <span className="text-strong">{row.name}</span>
                {row.partner ? <span>· partner {row.partner.code}</span> : null}
                <span>· access revoked {row.revokedAt ? formatDay(row.revokedAt, timezone) : ""}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <AddConnection open={adding === "direct"} onClose={() => setAdding(null)} scopes={data.scopes} />
      <ConnectPartner open={adding === "partner"} onClose={() => setAdding(null)} scopes={data.scopes} />
    </Panel>
  );
}

function ConnectionCard({ connection, scopes, timezone }: { connection: Connection; scopes: readonly ScopeRow[]; timezone: string }) {
  const { companyId } = useCompany();
  const revoke = useMutation(api.developer.revokeConnection);
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  return (
    <li className="grid content-start gap-3 rounded-2xl white-box p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span aria-hidden className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-600 ring-1 ring-brand-500/20">
            {connection.kind === "partner" ? <Handshake className="size-5" /> : <Building2 className="size-5" />}
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-semibold text-strong">{connection.name}</h3>
            <p className="text-xs text-muted-foreground">
              {connection.kind === "partner" && connection.partner ? `Integration partner · ${connection.partner.code}` : "Your own integration"}
              {connection.authorizedBy ? ` · authorized by ${connection.authorizedBy}` : ""} · {formatDay(connection.authorizedAt, timezone)}
            </p>
          </div>
        </div>
        {connection.problem ? <StatusDot tone="attention">Not working</StatusDot> : <StatusDot tone="good">Working</StatusDot>}
      </div>
      {connection.problem ? (
        <p role="status" className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">
          {connection.problem}
        </p>
      ) : null}
      <PermissionSummary scopes={connection.scopeWords} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <LastUsed at={connection.lastUsedAt} timezone={timezone} />
        <span className="text-muted-foreground">
          Keys: <span className="text-strong">{connection.activeKeys.live} live, {connection.activeKeys.test} test</span>
        </span>
        <span className="text-muted-foreground">
          Webhooks: <span className="text-strong">{connection.endpoints}</span>
        </span>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          Change permissions
        </Button>
        <Button
          size="sm"
          variant="destructive-outline"
          onClick={() =>
            void confirm.ask({
              title: `Revoke access for ${connection.name}?`,
              body: "Its keys stop working at once, its webhooks are turned off and waiting deliveries are cancelled. Records it already sent stay in Selestial. This can't be undone: to connect it again, make a new connection.",
              details: [
                { label: "Connection", value: connection.name },
                { label: "Active keys", value: `${connection.activeKeys.live + connection.activeKeys.test}` },
              ],
              confirmLabel: "Revoke access",
              cancelLabel: "Keep it connected",
              tone: "danger",
              action: () => revoke({ companyId, connectionId: connection.id }),
            })
          }
        >
          <Unplug aria-hidden className="size-4" /> Revoke access
        </Button>
      </div>
      {confirm.element}
      <ChangePermissions open={editing} onClose={() => setEditing(false)} connection={connection} scopes={scopes} />
    </li>
  );
}

function ScopePicker({ scopes, value, onChange }: { scopes: readonly ScopeRow[]; value: readonly string[]; onChange: (next: string[]) => void }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="pb-1.5 text-sm font-medium text-strong">What this connection can access</legend>
      {scopes.map((row) => (
        <CheckboxRow
          key={row.scope}
          bordered
          checked={value.includes(row.scope)}
          onCheckedChange={(on) => onChange(on ? [...value, row.scope] : value.filter((scope) => scope !== row.scope))}
          title={row.words}
          description={row.scope === "consent:write" ? "Only consent the person actually gave on your form, with the wording they saw. Contact details alone are never permission." : row.inPlan ? undefined : "Your plan doesn't include this, so it won't work until it does."}
        />
      ))}
    </fieldset>
  );
}

function AddConnection({ open, onClose, scopes }: { open: boolean; onClose: () => void; scopes: readonly ScopeRow[] }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a connection" description="For something your own team builds, like your website's quote form. You'll make its key next, in API keys.">
      <AddConnectionForm onClose={onClose} scopes={scopes} />
    </Modal>
  );
}

function AddConnectionForm({ onClose, scopes }: { onClose: () => void; scopes: readonly ScopeRow[] }) {
  const { companyId } = useCompany();
  const create = useMutation(api.developer.createConnection);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>(["inquiries:write", "inquiries:read"]);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await create({ companyId, name, scopes: picked });
          onClose();
        });
      }}
    >
      <Field label="Name" hint="So you can tell it apart, for example “Website quote form”." required>
        <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus />
      </Field>
      <ScopePicker scopes={scopes} value={picked} onChange={setPicked} />
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          Add connection
        </Button>
      </div>
    </form>
  );
}

function ConnectPartner({ open, onClose, scopes }: { open: boolean; onClose: () => void; scopes: readonly ScopeRow[] }) {
  return (
    <Modal open={open} onClose={onClose} title="Connect a partner" description="An integration partner gives you a code. You choose what it may do for this company only; other companies it works with decide for themselves.">
      <ConnectPartnerForm onClose={onClose} scopes={scopes} />
    </Modal>
  );
}

function ConnectPartnerForm({ onClose, scopes }: { onClose: () => void; scopes: readonly ScopeRow[] }) {
  const { companyId } = useCompany();
  const connect = useMutation(api.developer.connectPartner);
  const [code, setCode] = useState("");
  const [picked, setPicked] = useState<string[]>(["inquiries:write", "inquiries:read"]);
  const clean = code.trim().toUpperCase();
  const wellFormed = /^P-[A-Z0-9]{6}$/.test(clean);
  const lookup = useQuery(api.developer.partnerByCode, wellFormed ? { companyId, code: clean } : "skip");
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await connect({ companyId, code: clean, scopes: picked });
          onClose();
        });
      }}
    >
      <Field label="Partner code" hint="It looks like P-7K2M9Q." required>
        <TextInput value={code} onChange={(event) => setCode(event.target.value)} maxLength={12} autoFocus autoComplete="off" spellCheck={false} className="font-mono uppercase" />
      </Field>
      {wellFormed && lookup === null ? <p className="text-sm text-muted-foreground">No Selestial partner has that code. Check it with the partner.</p> : null}
      {lookup ? (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-border bg-muted/50 p-3 text-sm">
          <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-600" />
          <div>
            <p className="font-medium text-strong">{lookup.name}</p>
            {lookup.website ? <p className="text-muted-foreground">{lookup.website}</p> : null}
            <p className="text-xs text-muted-foreground">{lookup.active ? "A partner approved by Selestial." : "Selestial has paused this partner. It can't be connected now."}</p>
          </div>
        </div>
      ) : null}
      <ScopePicker scopes={scopes} value={picked} onChange={setPicked} />
      <p className="text-xs text-muted-foreground">After connecting, make a key for the partner in API keys and send it to them securely. Partners never see your other connections, records sent by others, or anything about other companies.</p>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!lookup?.active}>
          Connect {lookup?.name ?? "partner"}
        </Button>
      </div>
    </form>
  );
}

function ChangePermissions({ open, onClose, connection, scopes }: { open: boolean; onClose: () => void; connection: Connection; scopes: readonly ScopeRow[] }) {
  return (
    <Modal open={open} onClose={onClose} title={`Permissions for ${connection.name}`} description="Taking a permission away works at once, for every key this connection has. Keys keep only the permissions their connection still has.">
      <ChangePermissionsForm onClose={onClose} connection={connection} scopes={scopes} />
    </Modal>
  );
}

function ChangePermissionsForm({ onClose, connection, scopes }: { onClose: () => void; connection: Connection; scopes: readonly ScopeRow[] }) {
  const { companyId } = useCompany();
  const update = useMutation(api.developer.updateConnection);
  const [picked, setPicked] = useState<string[]>([...connection.scopes]);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await update({ companyId, connectionId: connection.id, scopes: picked });
          onClose();
        });
      }}
    >
      <ScopePicker scopes={scopes} value={picked} onChange={setPicked} />
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          Save permissions
        </Button>
      </div>
    </form>
  );
}

function Boundaries() {
  return (
    <Panel title="What the API never does">
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <p className="text-strong">
          Everything sent through the API goes through the same checks as your own forms: duplicate matching, review, approvals, paused agents, contact permission and sending hours. A connection can&rsquo;t book, quote, charge, refund, hire or reject anyone, export documents, or tell an agent what to do.
        </p>
        <p className="text-muted-foreground">
          Every request is recorded with the connection that made it, and shows in Activity history as, for example, &ldquo;Website quote form (integration) submitted a new inquiry&rdquo;. <DocsLink anchor="plan-boundaries">How plan limits and permissions apply</DocsLink>
        </p>
      </div>
    </Panel>
  );
}

export function DeveloperOverview() {
  return (
    <>
      <DeveloperTabs active="overview" />
      <Guard>
        <OverviewInner />
      </Guard>
    </>
  );
}
