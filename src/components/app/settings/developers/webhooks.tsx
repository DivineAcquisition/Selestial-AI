"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OwnerOnly } from "@/components/app/settings/billing";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { Activity, HistoryIcon, Plus, RefreshCw, SendIcon, Trash, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { CheckboxRow, RadioGroup, Select } from "@/components/ui/selection";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DeveloperTabs, DocsLink, formatWhen, ModeBadge, NotYetGranted, SECRET_NOTES, SecretReveal, StatusDot } from "./shared";

type Overview = FunctionReturnType<typeof api.developer.overview>;
type Endpoint = FunctionReturnType<typeof api.developer.webhooks>[number];
type Delivery = Endpoint["deliveries"][number];

const DISABLED_WORDS: Record<string, string> = {
  owner: "Turned off by you.",
  failures: "Turned off after deliveries kept failing. Fix the receiver, send a test event, then turn it back on.",
  staff: "Turned off by Selestial.",
};

/**
 * Settings › Developer access › Webhooks. Where Selestial tells a connection's server that something it sent
 * changed. Each endpoint has its own signing secret, shown once; every delivery and attempt is listed, and any
 * finished delivery can be sent again as the same event.
 */
function WebhooksInner() {
  const { companyId, role, timezone } = useCompany();
  const overview = useQuery(api.developer.overview, role === "owner" ? { companyId } : "skip");
  const endpoints = useQuery(api.developer.webhooks, role === "owner" ? { companyId } : "skip");
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  if (role !== "owner") return <OwnerOnly what="Developer access" />;
  if (overview === undefined || endpoints === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  const granted = overview.access?.status === "granted";
  if (!granted && endpoints.length === 0) return <NotYetGranted />;
  const connections = overview.connections.filter((row) => row.status === "active");
  const open = endpoints.find((row) => row.id === history) ?? null;
  return (
    <div className="grid gap-5">
      <Panel
        title="Webhook endpoints"
        action={
          granted ? (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)} disabled={connections.length === 0 || !overview.signingReady}>
              <Plus aria-hidden className="size-4" /> Add an endpoint
            </Button>
          ) : null
        }
      >
        <div className="mb-4 grid gap-1 text-sm text-muted-foreground">
          <p>
            Selestial sends a signed message to your server when something a connection sent is accepted or changes status. Messages carry only ids and statuses, never names, contact details or notes. The same message can arrive more than once, and not always in order. <DocsLink anchor="webhooks">Receiving webhooks</DocsLink>
          </p>
          {!overview.signingReady ? (
            <p role="status" className="flex items-start gap-2 text-strong">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
              Webhook signing isn&rsquo;t set up on Selestial&rsquo;s side yet, so endpoints can&rsquo;t be added. Selestial has been told.
            </p>
          ) : null}
        </div>
        {endpoints.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
            <Activity aria-hidden className="mx-auto mb-2 size-6 text-brand-600" />
            No endpoints yet.
          </div>
        ) : (
          <ul className="grid gap-3">
            {endpoints.map((endpoint) => (
              <EndpointCard key={endpoint.id} endpoint={endpoint} timezone={timezone} onSecret={setSecret} onHistory={() => setHistory(endpoint.id)} />
            ))}
          </ul>
        )}
      </Panel>
      <AddEndpoint open={adding} onClose={() => setAdding(false)} connections={connections} events={overview.events} onCreated={(value) => setSecret({ title: "Your endpoint's signing secret", value })} />
      <SecretReveal open={secret !== null} onClose={() => setSecret(null)} title={secret?.title ?? ""} what="signing secret" value={secret?.value ?? null} notes={SECRET_NOTES} />
      <Sheet open={open !== null} onOpenChange={(next) => (next ? undefined : setHistory(null))}>
        <SheetPopup side="right" className="max-w-xl bg-card p-0">{open ? <DeliveryHistory endpoint={open} timezone={timezone} /> : null}</SheetPopup>
      </Sheet>
    </div>
  );
}

function endpointState(endpoint: Endpoint): { tone: "good" | "attention" | "off"; words: string } {
  if (!endpoint.connectionActive) return { tone: "off", words: "Connection revoked" };
  if (endpoint.status !== "enabled") return { tone: endpoint.disabledReason === "owner" ? "off" : "attention", words: "Turned off" };
  if (endpoint.failedInRow > 0) return { tone: "attention", words: `Last ${endpoint.failedInRow === 1 ? "delivery" : `${endpoint.failedInRow} deliveries`} failed` };
  return { tone: "good", words: "On" };
}

function EndpointCard({ endpoint, timezone, onSecret, onHistory }: { endpoint: Endpoint; timezone: string; onSecret: (secret: { title: string; value: string }) => void; onHistory: () => void }) {
  const { companyId } = useCompany();
  const setEnabled = useMutation(api.developer.setEndpointEnabled);
  const rotate = useMutation(api.developer.rotateEndpointSecret);
  const remove = useMutation(api.developer.deleteEndpoint);
  const test = useMutation(api.developer.sendTestEvent);
  const confirm = useConfirm();
  const { busy, error, run } = useRun();
  const [tested, setTested] = useState(false);
  const state = endpointState(endpoint);
  const id = endpoint.id as Id<"webhookEndpoints">;
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <p className="font-mono text-sm break-all text-strong">{endpoint.url}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <ModeBadge mode={endpoint.mode} />
            <span>{endpoint.connectionName}</span>
            {endpoint.description ? <span>· {endpoint.description}</span> : null}
            <span>· secret {endpoint.secretHint}</span>
            {endpoint.rotating ? <span>· the previous secret also signs until {formatWhen(endpoint.rotating, timezone)}</span> : null}
          </p>
        </div>
        <StatusDot tone={state.tone}>{state.words}</StatusDot>
      </div>
      {endpoint.status !== "enabled" && endpoint.disabledReason ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-strong">{DISABLED_WORDS[endpoint.disabledReason] ?? "Turned off."}</p> : null}
      <p className="text-sm">
        <span className="text-muted-foreground">Sends: </span>
        <span className="text-strong">{endpoint.events.join(", ")}</span>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>
          Last delivered: <span className="text-strong">{endpoint.lastSuccessAt ? formatWhen(endpoint.lastSuccessAt, timezone) : "never"}</span>
        </span>
        {endpoint.lastFailureAt ? (
          <span>
            Last failure: <span className="text-strong">{formatWhen(endpoint.lastFailureAt, timezone)}</span>
          </span>
        ) : null}
      </div>
      {tested ? (
        <p role="status" className="text-sm text-strong">
          Test event queued. It shows in the delivery history in a few seconds.
        </p>
      ) : null}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        <Button size="sm" variant="outline" onClick={onHistory}>
          <HistoryIcon aria-hidden className="size-4" /> Delivery history ({endpoint.deliveries.length})
        </Button>
        {endpoint.connectionActive ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => (await test({ companyId, endpointId: id }), setTested(true)))}>
            <SendIcon aria-hidden className="size-4" /> Send test event
          </Button>
        ) : null}
        {endpoint.status === "enabled" ? (
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => setEnabled({ companyId, endpointId: id, enabled: false }))}>
            Turn off
          </Button>
        ) : endpoint.connectionActive ? (
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => setEnabled({ companyId, endpointId: id, enabled: true }))}>
            Turn on
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void confirm.ask({
              title: "Make a new signing secret?",
              body: "For the next 24 hours each delivery carries two signatures, one with each secret, so your server can switch without missing anything. After that only the new secret signs.",
              details: [{ label: "Endpoint", value: endpoint.url }],
              confirmLabel: "Make a new secret",
              cancelLabel: "Keep the current one",
              action: async () => {
                const made = await rotate({ companyId, endpointId: id });
                onSecret({ title: "Your endpoint's new signing secret", value: made.secret });
              },
            })
          }
        >
          <RefreshCw aria-hidden className="size-4" /> New signing secret
        </Button>
        <Button
          size="sm"
          variant="destructive-outline"
          onClick={() =>
            void confirm.ask({
              title: "Remove this endpoint?",
              body: "Nothing more is sent to it, and deliveries waiting to be tried are cancelled. Its delivery history goes too.",
              details: [{ label: "Endpoint", value: endpoint.url }],
              confirmLabel: "Remove endpoint",
              cancelLabel: "Keep it",
              tone: "danger",
              action: () => remove({ companyId, endpointId: id }),
            })
          }
        >
          <Trash aria-hidden className="size-4" /> Remove
        </Button>
      </div>
      {confirm.element}
    </li>
  );
}

function deliveryState(delivery: Delivery): { tone: "good" | "attention" | "off" | "info"; words: string } {
  if (delivery.status === "delivered") return { tone: "good", words: "Delivered" };
  if (delivery.status === "failed") return { tone: "attention", words: "Delivery failed" };
  if (delivery.status === "cancelled") return { tone: "off", words: "Not sent" };
  return { tone: "info", words: delivery.attempts ? "Waiting to try again" : "Sending" };
}

function DeliveryHistory({ endpoint, timezone }: { endpoint: Endpoint; timezone: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-border py-3 pr-12 pl-4">
        <SheetTitle className="text-base font-semibold text-strong">Delivery history</SheetTitle>
        <p className="mt-0.5 font-mono text-xs break-all text-muted-foreground">{endpoint.url}</p>
      </div>
      {endpoint.deliveries.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing sent to this endpoint yet. Use Send test event to try it.</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {endpoint.deliveries.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} timezone={timezone} canReplay={endpoint.status === "enabled" && endpoint.connectionActive} />
          ))}
        </ul>
      )}
      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">The 25 most recent deliveries. A failed delivery is tried up to 8 times over about 42 hours.</p>
    </div>
  );
}

function DeliveryRow({ delivery, timezone, canReplay }: { delivery: Delivery; timezone: string; canReplay: boolean }) {
  const { companyId } = useCompany();
  const redeliver = useMutation(api.developer.redeliver);
  const { busy, error, run } = useRun();
  const [again, setAgain] = useState(false);
  const state = deliveryState(delivery);
  return (
    <li className="grid gap-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-strong">{delivery.type}</span>
          {delivery.manual === "test" ? <Badge variant="outline" size="sm">Test event</Badge> : null}
          {delivery.replay ? <Badge variant="outline" size="sm">Sent again</Badge> : null}
        </div>
        <StatusDot tone={state.tone}>{state.words}</StatusDot>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatWhen(delivery.createdAt, timezone)}
        {delivery.eventId ? (
          <>
            {" · event "}
            <code className="font-mono">{delivery.eventId}</code>
          </>
        ) : null}
        {` · ${delivery.attempts} ${delivery.attempts === 1 ? "attempt" : "attempts"}`}
      </p>
      <p className="text-strong">{delivery.cancelled ?? delivery.result}</p>
      {delivery.status === "pending" && delivery.nextAttemptAt && delivery.attempts > 0 ? <p className="text-xs text-muted-foreground">Next try {formatWhen(delivery.nextAttemptAt, timezone)}.</p> : null}
      {delivery.log.length > 1 ? (
        <details className="text-xs">
          <summary className="cursor-pointer rounded text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Every attempt</summary>
          <ol className="mt-1 grid gap-0.5 pl-4 text-muted-foreground">
            {delivery.log.map((row, index) => (
              <li key={index} className="list-decimal">
                {formatWhen(row.at, timezone)}: {row.result}
                {row.ms !== undefined ? ` (${row.ms} ms)` : ""}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {delivery.status !== "pending" && delivery.manual !== "test" && canReplay ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(async () => (await redeliver({ companyId, deliveryId: delivery.id }), setAgain(true)))}>
            <RefreshCw aria-hidden className="size-3.5" /> Try delivery again
          </Button>
          {again ? (
            <span role="status" className="text-xs text-muted-foreground">
              Queued as the same event, with the same id.
            </span>
          ) : null}
        </div>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

function AddEndpoint({ open, onClose, connections, events, onCreated }: { open: boolean; onClose: () => void; connections: Overview["connections"]; events: Overview["events"]; onCreated: (secret: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a webhook endpoint" description="An https address on a server you control. Selestial checks it leads to a public server and never follows redirects.">
      <AddEndpointForm onClose={onClose} connections={connections} events={events} onCreated={onCreated} />
    </Modal>
  );
}

const MODES = [
  { value: "live", label: "Live", description: "Events for real records, sent with a live key." },
  { value: "test", label: "Test", description: "Events for labelled test records sent with a test key. Nothing real." },
] as const;

function AddEndpointForm({ onClose, connections, events, onCreated }: { onClose: () => void; connections: Overview["connections"]; events: Overview["events"]; onCreated: (secret: string) => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.developer.createEndpoint);
  const [connectionId, setConnectionId] = useState<string>(connections[0]?.id ?? "");
  const connection = connections.find((row) => row.id === connectionId);
  const [url, setUrl] = useState("https://");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<"live" | "test">("live");
  const allowed = events.filter((event) => connection?.scopeWords.some((row) => row.scope === event.scope && row.inPlan));
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? allowed.map((event) => event.type);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!connection) return;
        void run(async () => {
          const made = await create({ companyId, connectionId: connection.id as Id<"integrationConnections">, url, events: chosen, mode, ...(description.trim() ? { description } : {}) });
          onClose();
          onCreated(made.secret);
        });
      }}
    >
      <Field label="Connection" required>
        <Select
          value={connectionId}
          onValueChange={(next) => {
            setConnectionId(next ?? "");
            setPicked(null);
          }}
          options={connections.map((row) => ({ value: row.id as string, label: row.name }))}
        />
      </Field>
      <Field label="Endpoint address" hint="Must start with https:// and use a public host name. No IP addresses, ports or credentials in it." required>
        <TextInput type="url" inputMode="url" value={url} onChange={(event) => setUrl(event.target.value)} maxLength={500} autoComplete="off" spellCheck={false} className="font-mono" />
      </Field>
      <Field label="Description" hint="Optional, for your own reference.">
        <TextInput value={description} onChange={(event) => setDescription(event.target.value)} maxLength={120} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="pb-1.5 text-sm font-medium text-strong">Events to send</legend>
        {allowed.length === 0 ? <p className="text-sm text-muted-foreground">This connection has no permission to check statuses, so there&rsquo;s nothing to send it. Give it a &ldquo;Check the status&rdquo; permission on the Overview first.</p> : null}
        {allowed.map((event) => (
          <CheckboxRow key={event.type} density="compact" checked={chosen.includes(event.type)} onCheckedChange={(on) => setPicked(on ? [...chosen, event.type] : chosen.filter((type) => type !== event.type))} title={event.words} description={event.type} />
        ))}
      </fieldset>
      <div className="grid gap-1.5 text-sm">
        <p id="endpoint-mode" className="font-medium text-strong">
          Kind of endpoint
        </p>
        <RadioGroup aria-labelledby="endpoint-mode" value={mode} onValueChange={(next) => setMode(next)} options={MODES} />
      </div>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!connection || chosen.length === 0}>
          Add endpoint
        </Button>
      </div>
    </form>
  );
}

export function DeveloperWebhooks() {
  return (
    <>
      <DeveloperTabs active="webhooks" />
      <Guard>
        <WebhooksInner />
      </Guard>
    </>
  );
}
