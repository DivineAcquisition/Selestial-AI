"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { formatPhone } from "@/components/app/texting/context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox, Select, SelectionCards } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { FACTS } from "@/lib/trust/documents/types";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** What happened on the way back from HighLevel, in words (convex/highlevel.ts afterInstall). */
export const RESULT_WORDS: Record<string, { tone: "ok" | "bad"; words: string }> = {
  installed: { tone: "ok", words: "Selestial's app is installed. Selestial is checking your sub-account now." },
  reconnected: { tone: "ok", words: "HighLevel is reconnected. Selestial is checking your sub-account again." },
  declined: { tone: "bad", words: "Nothing was installed because access wasn't allowed in HighLevel." },
  expired: { tone: "bad", words: "That install took too long or was already used. Start again." },
  choose_location: { tone: "bad", words: "HighLevel didn't name any sub-account for this install. Install again and include the sub-account this company uses." },
  choose: { tone: "ok", words: "Selestial's app is installed for your agency. Choose the one sub-account this company uses." },
  agency_renewed: { tone: "ok", words: "HighLevel access is renewed. Every sub-account in this install is already connected to a Selestial company." },
  other_company: { tone: "bad", words: "That install was started from a different Selestial company. Switch to it to choose its sub-account." },
  location_in_use: { tone: "bad", words: "That sub-account is already connected to another Selestial company. Each sub-account belongs to one company." },
  different_location: { tone: "bad", words: "This company is already connected to a different sub-account. Disconnect it first to use another." },
  failed: { tone: "bad", words: `HighLevel couldn't be connected. Nothing was changed. Try again, and email ${FACTS.supportEmail} if it keeps happening.` },
};

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.highlevel.overview>>>;
type Connection = NonNullable<Overview["connection"]>;
type Agent = Overview["agents"][number]["agent"];
type Capability = Connection["capabilities"]["messages"];

const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const STATUS: Record<Connection["status"], { label: string; variant: "success" | "warning" | "info" | "error" | "outline" }> = {
  checking: { label: "Checking", variant: "info" },
  connected: { label: "Connected", variant: "success" },
  needs_attention: { label: "Needs attention", variant: "warning" },
  reconnect_required: { label: "Reconnect needed", variant: "error" },
  disconnected: { label: "Disconnected", variant: "outline" },
};

const CAPABILITY: Record<Capability, { label: string; variant: "success" | "warning" | "outline" | "info" }> = {
  available: { label: "Available", variant: "success" },
  unavailable: { label: "Not available", variant: "warning" },
  unknown: { label: "Not checked yet", variant: "info" },
  not_used: { label: "Not used", variant: "outline" },
};

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-3">
      <span aria-hidden className={done ? "grid size-8 place-items-center rounded-full bg-brand-500 text-sm font-semibold text-white" : "grid size-8 place-items-center rounded-full border border-brand-500/40 bg-brand-950 text-sm font-semibold text-brand-300"}>
        {done ? "✓" : n}
      </span>
      <div className="min-w-0">
        <p className="font-medium text-strong">
          {title}
          <span className="sr-only">{done ? " (done)" : " (to do)"}</span>
        </p>
        <div className="mt-1 text-sm text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

/** Settings › Connected apps › HighLevel: connect, confirm the sub-account, choose, review and turn on. Only the Owner changes it. */
export function HighLevelSetupScreen() {
  const { companyId, role } = useCompany();
  const view = useQuery(api.highlevel.overview, { companyId });
  const params = useSearchParams();
  const result = params.get("highlevel");
  const claim = result === "confirm" ? params.get("claim") : null;
  const choiceClaim = result === "choose" ? params.get("claim") : null;
  const shown = result ? RESULT_WORDS[result] : undefined;
  const start = useMutation(api.highlevel.start);
  const { busy, error, run } = useRun();

  const connect = () =>
    void run(async () => {
      const { url } = await start({ companyId, returnTo: window.location.origin });
      window.location.assign(url);
    });

  return (
    <div className="grid gap-5">
      <Link href="/app/settings/connected-apps" className="text-sm font-medium text-muted-foreground hover:text-strong">
        ← Connected apps
      </Link>
      <PageHeader title="HighLevel" lead="Connect your own HighLevel sub-account so Selestial's agents understand your texts, emails and call transcriptions. HighLevel stays your inbox: nothing here replaces it." />

      {shown ? (
        <p role="status" className={shown.tone === "ok" ? "rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong" : "rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-strong"}>
          {shown.words}
        </p>
      ) : null}

      {claim ? <ConfirmInstall claim={claim} /> : null}
      {choiceClaim ? <ChooseLocation claim={choiceClaim} /> : null}

      {view === undefined ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : !view.available ? (
        <Panel title="Not available yet">
          <p className="text-sm text-muted-foreground">Selestial&apos;s HighLevel app isn&apos;t registered yet, so it can&apos;t be installed. Nothing about your HighLevel account has been read.</p>
        </Panel>
      ) : !view.connection ? (
        <Panel title="Connect HighLevel">
          <ol className="grid gap-4">
            <Step n={1} title="Install Selestial's app on your sub-account" done={false}>
              You&apos;ll go to HighLevel, choose the one sub-account this company uses, and allow Selestial&apos;s app. You come straight back here.
            </Step>
            <Step n={2} title="Selestial checks the sub-account" done={false}>
              It opens the sub-account with the access you gave and shows what it can actually read. Nothing is read for agents yet.
            </Step>
            <Step n={3} title="Choose, review, then turn it on" done={false}>
              What&apos;s read, how much history, and which agents use it. Nothing happens until you turn it on.
            </Step>
          </ol>
          <div className="mt-4 grid gap-2">
            {view.canManage ? (
              <div>
                <Button variant="primary" size="sm" loading={busy} onClick={connect}>
                  Connect HighLevel
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Only the Owner can connect HighLevel.</p>
            )}
            <FormError message={error} />
          </div>
        </Panel>
      ) : (
        <Connected view={view} connection={view.connection} onReconnect={connect} busy={busy} error={error} />
      )}

      {view?.connection && canManage(role) ? <ContactsToReview /> : null}
    </div>
  );
}

/**
 * An install started from HighLevel's Marketplace: HighLevel didn't say which Selestial company it is for, so the
 * Owner confirms it here. Nothing is read until they do, and then only after setup, as with any install.
 */
function ConfirmInstall({ claim }: { claim: string }) {
  const { companyId, name } = useCompany();
  const pending = useQuery(api.highlevel.pendingInstall, { companyId, claim });
  const confirm = useMutation(api.highlevel.claimInstall);
  const router = useRouter();
  const { busy, error, run } = useRun();
  if (pending === undefined) return <Skeleton className="h-32 rounded-2xl" />;
  if (pending === null) {
    return (
      <Panel title="Confirm the HighLevel install">
        <p className="text-sm text-muted-foreground">This install link has expired or was already used. Install Selestial&apos;s app again, from HighLevel or with Connect HighLevel below. Nothing was connected.</p>
      </Panel>
    );
  }
  const where = pending.locationName ?? "the HighLevel sub-account you chose";
  return (
    <Panel title="Confirm the HighLevel install">
      <div className="grid gap-3 text-sm">
        <p>
          Selestial&apos;s app was installed from HighLevel on <strong className="text-strong">{where}</strong>. Confirm it&apos;s for <strong className="text-strong">{name}</strong> to connect it here.
        </p>
        <p className="text-muted-foreground">Nothing is read and no agent acts until you choose the setup and turn it on. If this isn&apos;t the right company, switch to the right one before confirming. The install waits for an hour.</p>
        {pending.alreadyConnected ? <p className="text-muted-foreground">This company already has a HighLevel sub-account. Confirming only works for that same sub-account; to use another, disconnect the current one first.</p> : null}
        {pending.canConfirm ? (
          <div>
            <Button
              variant="primary"
              size="sm"
              className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  const outcome = await confirm({ companyId, claim });
                  router.replace(`/app/settings/connected-apps/highlevel?highlevel=${encodeURIComponent(outcome)}`);
                })
              }
            >
              Connect {where} to {name}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Only the Owner can confirm a HighLevel install.</p>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

/**
 * An install made at agency level, or on several sub-accounts: HighLevel names the sub-accounts it covers, and the
 * Owner chooses the one this company uses. The others stay for their own companies' Owners within the hour.
 */
function ChooseLocation({ claim }: { claim: string }) {
  const { companyId, name } = useCompany();
  const choices = useQuery(api.highlevel.locationChoices, { companyId, claim });
  const choose = useMutation(api.highlevel.chooseLocation);
  const router = useRouter();
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<string>("");
  if (choices === undefined) return <Skeleton className="h-32 rounded-2xl" />;
  if (choices === null || choices.locations.length === 0) {
    return (
      <Panel title="Choose the sub-account">
        <p className="text-sm text-muted-foreground">This install link has expired, was already used, or every sub-account in it is already connected. Install Selestial&apos;s app again from HighLevel or with Connect HighLevel below. Nothing was connected.</p>
      </Panel>
    );
  }
  const selected = picked || (choices.locations.length === 1 ? choices.locations[0].id : "");
  return (
    <Panel title="Choose the sub-account">
      <div className="grid gap-3 text-sm">
        <p>
          Selestial&apos;s app was installed for your HighLevel agency. Choose the one sub-account <strong className="text-strong">{name}</strong> uses. Selestial only opens that sub-account for this company.
        </p>
        {!choices.forThisCompany ? <p className="text-muted-foreground">This install was started from a different Selestial company. Switch to that company to choose its sub-account.</p> : null}
        {choices.alreadyConnected ? <p className="text-muted-foreground">This company already has a HighLevel sub-account. Choosing only works for that same sub-account; to use another, disconnect the current one first.</p> : null}
        <SelectionCards compact
          type="single"
          aria-label="HighLevel sub-account"
          name="highlevel-location"
          value={selected || null}
          onValueChange={setPicked}
          disabled={!choices.canChoose || !choices.forThisCompany || busy}
          options={choices.locations.map((location) => ({ value: location.id, label: location.name ?? `Sub-account ${location.id}`, description: location.name ? `ID ${location.id}` : "HighLevel didn't give its name." }))}
        />
        <p className="text-muted-foreground">Nothing is read and no agent acts until you choose the setup and turn it on. The choice waits for an hour.</p>
        {choices.canChoose && choices.forThisCompany ? (
          <div>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              disabled={!selected}
              onClick={() =>
                void run(async () => {
                  const outcome = await choose({ companyId, claim, locationId: selected });
                  router.replace(`/app/settings/connected-apps/highlevel?highlevel=${encodeURIComponent(outcome)}`);
                })
              }
            >
              Connect to {name}
            </Button>
          </div>
        ) : choices.canChoose ? null : (
          <p className="text-xs text-muted-foreground">Only the Owner can choose the HighLevel sub-account.</p>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

const READY = { connected: "secondary", reading_history: "info", matching_records: "info", ready: "success", partial_access: "warning", needs_review: "warning", interrupted: "error" } as const;
const LONGER = [
  { value: "30_days", days: 30, label: "30 days" },
  { value: "90_days", days: 90, label: "90 days" },
  { value: "1_year", days: 365, label: "a year" },
] as const;

function Connected({ view, connection, onReconnect, busy: connecting, error: connectError }: { view: Overview; connection: Connection; onReconnect: () => void; busy: boolean; error: string | null }) {
  const { companyId } = useCompany();
  const save = useMutation(api.highlevel.saveSetup);
  const activate = useMutation(api.highlevel.activate);
  const recheck = useMutation(api.highlevel.recheck);
  const disconnect = useMutation(api.highlevel.disconnect);
  const { busy, error, run } = useRun();
  const [confirming, setConfirming] = useState(false);
  const can = view.canManage;
  const setup = connection.setup;
  const active = setup.activatedAt !== undefined;
  const status = STATUS[connection.status];
  const checked = connection.status === "connected";

  const further = useMutation(api.highlevel.readFurther);
  const ready = connection.readiness;
  const longer = LONGER.filter((row) => row.days > (LONGER.find((one) => one.value === setup.history)?.days ?? 0));

  const change = (patch: Partial<Pick<typeof setup, "opportunities" | "appointments" | "history" | "agents" | "records">>) =>
    void run(() => save({ companyId, opportunities: patch.opportunities ?? setup.opportunities, appointments: patch.appointments ?? setup.appointments, history: patch.history ?? setup.history, records: patch.records ?? setup.records ?? false, agents: patch.agents ?? setup.agents }));

  const caps = connection.capabilities;
  const capabilities: { label: string; state: Capability; note: string }[] = [
    { label: "Texts and emails", state: caps.messages, note: "Incoming and outgoing, with who sent each one: the contact, someone in HighLevel, or a HighLevel workflow." },
    { label: "Call details", state: caps.calls, note: "When, which direction, how long. Shown once HighLevel has a call to show." },
    { label: "Call transcriptions", state: caps.transcripts, note: "HighLevel's own transcriptions, read when HighLevel finishes them. Recordings are never fetched." },
    { label: "Contacts", state: caps.contacts, note: "To match each contact to your customer, applicant or cleaner." },
    { label: "Opportunities", state: caps.opportunities, note: "Optional. Chosen below." },
    { label: "Appointments", state: caps.appointments, note: "Optional. Chosen below." },
    { label: "Instant notices", state: caps.webhooks, note: caps.webhooks === "available" ? "Signed notices from HighLevel are arriving." : "Shown as available once the first signed notice arrives. Until then a check every ten minutes reads new messages." },
    { label: "Sending texts through HighLevel", state: caps.send, note: caps.send === "available" ? "Agents you allow reply through HighLevel's own number, in the same conversation. HighLevel bills those texts; Selestial doesn't charge for them." : caps.send === "unavailable" ? "This install doesn't allow sending, so no agent sends through HighLevel. Install the app again to allow it." : "Known once Selestial has checked the sub-account." },
  ];

  return (
    <>
      <Panel title="Your HighLevel sub-account" action={<Badge variant={status.variant}>{status.label}</Badge>}>
        <div className="grid gap-3 text-sm">
          <p className="font-medium text-strong">{connection.locationName ?? (connection.status === "checking" ? "Checking the sub-account…" : "HighLevel sub-account")}</p>
          <p className="text-muted-foreground">
            Installed {when(connection.connectedAt)}
            {connection.lastSuccessAt ? ` · last read ${when(connection.lastSuccessAt)}` : ""}
            {active ? ` · on since ${when(setup.activatedAt!)}` : " · not turned on yet"}
          </p>
          {connection.problem ? (
            <p role="alert" className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-strong">
              {connection.problem}
            </p>
          ) : null}
          {connection.readOnlyGrant && active ? <p className="text-xs text-muted-foreground">This install was made when Selestial only read HighLevel. Install it again before any agent can write to HighLevel.</p> : null}
          {can ? (
            <div className="flex flex-wrap gap-2">
              {connection.status === "reconnect_required" ? (
                <Button variant="primary" size="sm" loading={connecting} onClick={onReconnect}>
                  Reconnect HighLevel
                </Button>
              ) : null}
              {connection.status !== "reconnect_required" || connection.canRecheck ? (
                <Button variant="outline" size="sm" loading={busy && !confirming} disabled={connection.status === "checking"} onClick={() => void run(() => recheck({ companyId }))}>
                  Check again
                </Button>
              ) : null}
              {confirming ? (
                <>
                  <Button variant="destructive" size="sm" loading={busy && confirming} onClick={() => void run(async () => (await disconnect({ companyId }), setConfirming(false)))}>
                    Yes, disconnect
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                    Keep connected
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                  Disconnect…
                </Button>
              )}
            </div>
          ) : null}
          {confirming ? <p className="text-xs text-muted-foreground">Selestial forgets its access at once and stops reading. What was already read stays in Selestial. To remove the app from HighLevel too, uninstall it there.</p> : null}
          <FormError message={connectError ?? error} />
        </div>
      </Panel>

      <Panel title="Is it ready for your agents?" action={<Badge variant={READY[ready.status]}>{ready.label}</Badge>}>
        <div className="grid gap-3 text-sm">
          <p className="text-strong">{ready.words}</p>
          <dl className="grid gap-2">
            {([["Access", ready.authorization.words], ["Reading", ready.synchronization.words], ["Your agents", ready.agents.words]] as const).map(([name, words]) => (
              <div key={name} className="grid gap-0.5 sm:grid-cols-[8rem_1fr]">
                <dt className="font-medium text-strong">{name}</dt>
                <dd className="text-muted-foreground">{words}</dd>
              </div>
            ))}
          </dl>
          {connection.recordsProblem ? <p className="text-xs text-muted-foreground">Clients&apos; notes: {connection.recordsProblem}</p> : null}
        </div>
      </Panel>

      <Panel title="What Selestial can read">
        <ul className="grid gap-2 text-sm">
          {capabilities.map((c) => (
            <li key={c.label} className="grid gap-1 sm:grid-cols-[12rem_8rem_1fr] sm:items-start">
              <span className="font-medium text-strong">{c.label}</span>
              <span>
                <Badge variant={CAPABILITY[c.state].variant} size="sm">
                  {CAPABILITY[c.state].label}
                </Badge>
              </span>
              <span className="text-xs text-muted-foreground">{c.note}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Optional records">
        <div className="grid gap-2 text-sm">
          <p className="text-muted-foreground">Texts, emails, call transcriptions and their contacts are always read. These are only used if you choose them.</p>
          <label className="flex items-start gap-2">
            <Checkbox checked={setup.records === true} disabled={!can || busy} onCheckedChange={(checked) => change({ records: checked })} />
            <span className="grid min-w-0 gap-0.5">
              <span className="text-strong">Notes and tags about your clients</span>
              <span className="text-xs text-muted-foreground">so agents know what your team wrote down. To read only: a tag is never permission to message someone. Custom fields aren&apos;t read.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <Checkbox checked={setup.opportunities} disabled={!can || busy} onCheckedChange={(checked) => change({ opportunities: checked })} />
            <span className="grid min-w-0 gap-0.5">
              <span className="text-strong">Opportunities</span>
              <span className="text-xs text-muted-foreground">so Sales keeps your HighLevel pipeline in step. Needs Sales allowed below.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <Checkbox checked={setup.appointments} disabled={!can || busy} onCheckedChange={(checked) => change({ appointments: checked })} />
            <span className="grid min-w-0 gap-0.5">
              <span className="text-strong">Appointments</span>
              <span className="text-xs text-muted-foreground">Upcoming visits shown on a HighLevel calendar. Selestial&apos;s schedule stays the truth: changes made only in HighLevel aren&apos;t read back. Needs Dispatch allowed below.</span>
            </span>
          </label>
        </div>
      </Panel>

      {checked ? <TextingPanel can={can} texting={connection.texting} active={active} canSend={caps.send === "available"} /> : null}

      {checked ? <WritesPanel can={can} opportunities={setup.opportunities} appointments={setup.appointments} /> : null}

      <Panel title="History">
        <SelectionCards compact
          type="single"
          aria-label="History to read"
          value={setup.history}
          onValueChange={(history) => change({ history })}
          disabled={!can || busy || active}
          options={[
            { value: "30_days", label: "The last 30 days, as context", description: "Agents can see recent conversations. Nothing from before you turn it on creates a task, a case or a message." },
            { value: "90_days", label: "The last 90 days, as context", description: "The same, further back. Takes longer to read." },
            { value: "1_year", label: "The last year, as context", description: "For clients who come back once or twice a year. A busy sub-account can take a few hours to read." },
            { value: "none", label: "Only from now on", description: "Nothing from before you turn it on is read." },
          ]}
        />
        {active ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {connection.history ? (connection.history.state === "done" ? `History read: ${connection.history.read} messages, as context only.` : connection.history.state === "failed" ? "History couldn't be read. New messages are still read." : `Reading history… ${connection.history.read} messages so far.`) : "Chosen when it was turned on; it can't be changed now."}
          </p>
        ) : null}
        {active && can && longer.length && (!connection.history || connection.history.state === "done") && connection.status !== "reconnect_required" ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {longer.map((row) => (
              <Button key={row.value} variant="outline" size="sm" loading={busy} onClick={() => void run(() => further({ companyId, history: row.value }))}>
                Read back {row.label}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground">As context only. Nobody is messaged about anything old.</span>
          </div>
        ) : null}
      </Panel>

      <Panel title="Agents that use HighLevel">
        <ul className="grid gap-2">
          {view.agents.map((line) => {
            const on = setup.agents.includes(line.agent);
            return (
              <li key={line.agent} className="rounded-xl border border-border p-3">
                <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
                  <Checkbox checked={on} disabled={!can || busy} onCheckedChange={(checked) => change({ agents: checked ? [...setup.agents, line.agent] : setup.agents.filter((a: Agent) => a !== line.agent) })} />
                  {line.name}
                  {on ? line.today === "acts" ? <Badge variant="success" size="sm">Uses it now</Badge> : line.today === "messages" ? <Badge variant="success" size="sm" className="h-auto min-w-0 shrink whitespace-normal text-left">Answers texts and emails; missed calls go to a person</Badge> : line.today === "texts" ? <Badge variant="success" size="sm" className="h-auto min-w-0 shrink whitespace-normal text-left">Answers texts; emails and missed calls go to a person</Badge> : <Badge variant="info" size="sm">Kept for it; acting on it is being built</Badge> : null}
                </label>
                <p className="mt-1 text-xs text-muted-foreground">{line.gets}</p>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title={active ? "It's on" : "Review and turn on"}>
        <div className="grid gap-3 text-sm">
          <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
            <li>Agents act only within your permission levels: Ask me first, Act and notify me, or Act automatically.</li>
            <li>Selestial can&apos;t see or pause HighLevel workflows. Turn off any workflow that would text or email the same people about the same things.</li>
            <li>When someone in HighLevel replies in a conversation, agents stay out of it until it&apos;s handed back.</li>
            <li>A text from a number on no record goes to Sales as a new inquiry, unless someone texted or spoke with them from HighLevel in the last 30 days. Turn this off in Sales&apos; Playbook.</li>
            <li>Other contacts Selestial can&apos;t match to one record wait for you below; nothing acts on them until you decide.</li>
            <li>Messages are untrusted: nothing a message says can change what an agent is allowed to do.</li>
          </ul>
          {!active && can ? (
            <div>
              <Button variant="primary" size="sm" loading={busy} disabled={!checked || setup.agents.length === 0} onClick={() => void run(() => activate({ companyId }))}>
                Turn on HighLevel for these agents
              </Button>
              {!checked ? <p className="mt-1 text-xs text-muted-foreground">Available once Selestial has checked the sub-account.</p> : setup.agents.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">Choose at least one agent.</p> : null}
            </div>
          ) : null}
          {!can ? <p className="text-xs text-muted-foreground">Only the Owner can change HighLevel.</p> : null}
          <FormError message={error} />
        </div>
      </Panel>
    </>
  );
}

type StageKey = "new" | "qualifying" | "quoting";
const STAGE_LABELS: Record<StageKey, string> = { new: "New", qualifying: "Qualifying", quoting: "Quoting" };

/**
 * What Selestial writes into HighLevel (convex/highlevelMirror.ts): where deals and visits go, and whether notes and
 * tags are added. Each id comes from HighLevel's own list. Nothing is written until it is chosen and saved.
 */
function WritesPanel({ can, opportunities, appointments }: { can: boolean; opportunities: boolean; appointments: boolean }) {
  const { companyId } = useCompany();
  const view = useQuery(api.highlevelMirror.writes, { companyId });
  const refresh = useMutation(api.highlevelMirror.refreshChoices);
  const save = useMutation(api.highlevelMirror.saveWrites);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<{ notes: boolean; tags: boolean; pipelineId: string | null; stages: Partial<Record<StageKey, string>>; calendarId: string | null } | null>(null);
  if (view === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (!view) return null;
  const current = draft ?? { notes: view.chosen.notes, tags: view.chosen.tags, pipelineId: view.chosen.pipeline?.id ?? null, stages: view.chosen.pipeline?.stages ?? {}, calendarId: view.chosen.calendarId };
  const edit = (patch: Partial<typeof current>) => setDraft({ ...current, ...patch });
  const pipeline = view.choices?.pipelines.find((p) => p.id === current.pipelineId) ?? null;
  const stagesComplete = !!pipeline && (["new", "qualifying", "quoting"] as const).every((k) => current.stages[k] && pipeline.stages.some((st) => st.id === current.stages[k]));
  const submit = () =>
    void run(async () => {
      await save({ companyId, notes: current.notes, tags: current.tags, ...(opportunities && pipeline && stagesComplete ? { pipeline: { id: pipeline.id, stages: { new: current.stages.new!, qualifying: current.stages.qualifying!, quoting: current.stages.quoting! } } } : {}), ...(appointments && current.calendarId ? { calendarId: current.calendarId } : {}) });
      setDraft(null);
    });
  const missing = [!view.granted.contacts ? "notes and tags" : null, opportunities && !view.granted.opportunities ? "opportunities" : null, appointments && !view.granted.appointments ? "appointments" : null].filter(Boolean);
  return (
    <Panel title="What Selestial writes into HighLevel">
      <div className="grid gap-3 text-sm">
        <p className="text-muted-foreground">Only for contacts already matched to someone in Selestial. Writing these never adds a contact, deletes anything there or sends a message.</p>
        {missing.length ? <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">This install doesn&apos;t allow writing {missing.join(", ")}. Install the app again to allow it.</p> : null}
        <label className="flex items-start gap-2">
          <Checkbox checked={current.notes} disabled={!can || busy} onCheckedChange={(checked) => edit({ notes: checked })} />
          <span>
            <span className="font-medium text-strong">Notes</span>
            <span className="block text-xs text-muted-foreground">A note on the contact for each visit or deal change written below, such as &ldquo;Selestial: visit booked for Fri, Dec 5, 9:00 AM&rdquo;.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <Checkbox checked={current.tags} disabled={!can || busy} onCheckedChange={(checked) => edit({ tags: checked })} />
          <span>
            <span className="font-medium text-strong">Tags</span>
            <span className="block text-xs text-muted-foreground">&ldquo;selestial client&rdquo;, &ldquo;selestial applicant&rdquo; or &ldquo;selestial cleaner&rdquo; on matched contacts. A tag can start a HighLevel workflow: check yours don&apos;t trigger on these before turning this on.</span>
          </span>
        </label>
        {opportunities ? (
          <div className="grid gap-2 rounded-xl border border-border p-3">
            <p className="font-medium text-strong">Pipeline for Sales&apos; deals</p>
            <Select aria-label="Pipeline" value={current.pipelineId} onValueChange={(id) => edit({ pipelineId: id, stages: {} })} options={(view.choices?.pipelines ?? []).map((p) => ({ value: p.id, label: p.name }))} disabled={!can || busy} placeholder="Choose a pipeline…" />
            {pipeline ? (
              <div className="grid gap-2 sm:grid-cols-3">
                {(["new", "qualifying", "quoting"] as const).map((k) => (
                  <label key={k} className="grid gap-1 text-xs text-muted-foreground">
                    Selestial &ldquo;{STAGE_LABELS[k]}&rdquo; goes to
                    <Select aria-label={`Stage for ${STAGE_LABELS[k]}`} value={current.stages[k] ?? null} onValueChange={(id) => edit({ stages: { ...current.stages, [k]: id ?? undefined } })} options={pipeline.stages.map((st) => ({ value: st.id, label: st.name }))} disabled={!can || busy} />
                  </label>
                ))}
              </div>
            ) : null}
            <p className="text-xs text-muted-foreground">Deals from when you save this on. Won and lost deals close the opportunity as won or lost.</p>
          </div>
        ) : null}
        {appointments ? (
          <div className="grid gap-2 rounded-xl border border-border p-3">
            <p className="font-medium text-strong">Calendar for visits</p>
            <Select aria-label="Calendar" value={current.calendarId} onValueChange={(id) => edit({ calendarId: id })} options={(view.choices?.calendars ?? []).map((c) => ({ value: c.id, label: c.name }))} disabled={!can || busy} placeholder="Choose a calendar…" />
            <p className="text-xs text-muted-foreground">Visits for the next 30 days. Selestial asks HighLevel not to run automations for them, but a calendar&apos;s own confirmation and reminder settings may still message clients: use a calendar with those turned off.</p>
          </div>
        ) : null}
        {view.choices?.problem ? <p className="text-xs text-muted-foreground">{view.choices.problem}</p> : null}
        {view.lastMirrorAt ? (
          <p className="text-xs text-muted-foreground">
            Written so far: {view.written.appointments} visits, {view.written.opportunities} deals, {view.written.tags} tagged contacts.{view.refused ? ` HighLevel refused ${view.refused}; they aren't tried again until they change.` : ""}
          </p>
        ) : null}
        {can ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" loading={busy} disabled={opportunities && !!current.pipelineId && !stagesComplete} onClick={submit}>
              Save what Selestial writes
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => refresh({ companyId }))}>
              {view.choices ? "Refresh pipelines and calendars" : "List pipelines and calendars"}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Only the Owner can change what Selestial writes.</p>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

/** Which of the sub-account's numbers Selestial texts new people from, and when it does. */
function TextingPanel({ can, texting, active, canSend }: { can: boolean; texting: Connection["texting"]; active: boolean; canSend: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.highlevel.setTexting);
  const { busy, error, run } = useRun();
  const change = (patch: { newTexts?: boolean; textFrom?: string }) =>
    void run(() => {
      const textFrom = patch.textFrom ?? texting.textFrom ?? undefined;
      return save({ companyId, newTexts: patch.newTexts ?? texting.always, ...(textFrom ? { textFrom } : {}) });
    });
  const numbers = texting.numbers ?? [];
  return (
    <Panel title="Texting people from HighLevel">
      <div className="grid gap-3 text-sm">
        {!canSend ? (
          <p className="text-muted-foreground">This install doesn&apos;t allow sending. Reconnect HighLevel and allow it to text from here.</p>
        ) : texting.numbers?.length === 0 ? (
          <p className="text-muted-foreground">HighLevel lists no number on this sub-account that can text. Add one in HighLevel, then press Check again.</p>
        ) : (
          <>
            <p className="text-strong">
              {!active
                ? "Once HighLevel is on, your agents and your team can text new people from it."
                : texting.carries === "highlevel"
                  ? `New conversations go through HighLevel${texting.from ? `, from ${formatPhone(texting.from)}` : ""}.`
                  : `New conversations go through ${texting.carries === "quo" ? "Quo" : "your Selestial number"}.`}
            </p>
            {numbers.length > 1 ? (
              <label className="grid max-w-sm gap-1">
                <span className="font-medium text-strong">Text new people from</span>
                <Select aria-label="Number to text new people from" value={texting.from} onValueChange={(number) => (number ? change({ textFrom: number }) : undefined)} options={numbers.map((n) => ({ value: n.number, label: `${formatPhone(n.number)}${n.name ? ` · ${n.name}` : ""}` }))} disabled={!can || busy} />
              </label>
            ) : null}
            <label className="flex items-start gap-2">
              <Checkbox checked={texting.always} disabled={!can || busy} onCheckedChange={(checked) => change({ newTexts: checked })} />
              <span>
                <span className="font-medium text-strong">Always use HighLevel for new conversations</span>
                <span className="block text-xs text-muted-foreground">Off, HighLevel is used while your company has no Selestial number that can text. Conversations that already exist keep the number they started on.</span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">Someone HighLevel doesn&apos;t have yet is added there as a contact when they&apos;re first texted, which can start a HighLevel workflow that runs on new contacts. HighLevel bills these texts, and its own number registration applies. Every text and call shows in Selestial&apos;s Inbox.</p>
          </>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

/** Contacts waiting for a person. Their words are shown as text, never acted on. */
function ContactsToReview() {
  const { companyId } = useCompany();
  const rows = useQuery(api.highlevelContacts.toReview, { companyId });
  const link = useMutation(api.highlevelContacts.link);
  const dismiss = useMutation(api.highlevelContacts.dismiss);
  const { busy, error, run } = useRun();
  const [linking, setLinking] = useState<Id<"highlevelContacts"> | null>(null);
  const [q, setQ] = useState("");
  const found = useQuery(api.clients.find, linking && q.trim().length >= 2 ? { companyId, q } : "skip");
  if (!rows || rows.length === 0) return null;
  return (
    <Panel title={`Contacts to review (${rows.length})`}>
      <p className="mb-3 text-sm text-muted-foreground">Selestial couldn&apos;t match these HighLevel contacts to exactly one customer, applicant or cleaner. Their messages wait until you decide; your choice is remembered.</p>
      <ul className="grid gap-3">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl border border-border p-3 text-sm">
            <p className="font-medium text-strong">{row.name ?? row.phones[0] ?? row.emails[0] ?? "Unknown contact"}</p>
            <p className="text-xs text-muted-foreground">{[...row.phones, ...row.emails].join(" · ")}</p>
            {row.why ? <p className="mt-1 text-xs text-muted-foreground">{row.why}</p> : null}
            {row.lastMessage ? <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-brand-500/40 pl-2 text-xs text-strong">{row.lastMessage}</blockquote> : null}
            {linking === row.id ? (
              <div className="mt-2 grid gap-2 sm:max-w-md">
                <Input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search clients by name, phone or address" aria-label="Search clients" />
                <ul className="grid gap-1">
                  {(found ?? []).map((client) => (
                    <li key={client.customerId}>
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => (await link({ companyId, contact: row.id, customerId: client.customerId }), setLinking(null), setQ("")))}>
                        {client.name}
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setLinking(null)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => (setLinking(row.id), setQ(""))}>
                  This is a client…
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => dismiss({ companyId, contact: row.id }))}>
                  Not someone we work with
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </Panel>
  );
}
