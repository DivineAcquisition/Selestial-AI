"use client";

/** The response and resolution times a contract promises, and how each client request did, with the history behind it. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { recordHref } from "@/lib/app/record-link";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip } from "./kit";

type Data = Extract<NonNullable<FunctionReturnType<typeof api.commercialCommitments.forContract>>, { allowed: true }>;
type Current = NonNullable<Data["current"]>;
type Standing = Data["requests"][number]["respond"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const toTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const toMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clockWords = (minute: number) => new Date(Date.UTC(2020, 0, 1, 0, minute)).toLocaleTimeString("en-US", { hour: "numeric", minute: minute % 60 ? "2-digit" : undefined, timeZone: "UTC" });
export function lengthWords(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round((minutes / 60) * 100) / 100;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
const when = (at: number, timeZone: string) => new Date(at).toLocaleString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function hoursWords(calendar: Current["calendar"]): string {
  if (calendar.kind === "always") return "counted day and night";
  return `counted ${calendar.days.map((day) => DAYS[day]).join(", ")}, ${clockWords(calendar.startMinute)} to ${clockWords(calendar.endMinute)}`;
}

type Times = { respond: string; resolve: string };
const asHours = (minutes: number | undefined) => (minutes === undefined ? "" : String(Math.round((minutes / 60) * 100) / 100));
const asMinutes = (hours: string) => (hours.trim() ? Math.round(Number(hours) * 60) : undefined);

function Edit({ contractId, current, onDone }: { contractId: Id<"serviceContracts">; current: Current | null; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialCommitments.save);
  const { busy, error, run } = useRun();
  const [normal, setNormal] = useState<Times>({ respond: asHours(current?.targets.normal.respondMinutes), resolve: asHours(current?.targets.normal.resolveMinutes) });
  const [urgent, setUrgent] = useState<Times>({ respond: asHours(current?.targets.urgent.respondMinutes), resolve: asHours(current?.targets.urgent.resolveMinutes) });
  const known = current?.calendar.kind === "hours" ? current.calendar : null;
  const [kind, setKind] = useState<"" | "always" | "hours">(current?.calendar.kind ?? "");
  const [days, setDays] = useState<string[]>(known?.days.map(String) ?? []);
  const [from, setFrom] = useState(known ? toTime(known.startMinute) : "");
  const [to, setTo] = useState(known ? toTime(known.endMinute % 1440) : "");
  const [pause, setPause] = useState(current?.pauseForClient ?? false);
  const [automatic, setAutomatic] = useState(current?.automaticCounts ?? false);
  const [warn, setWarn] = useState(asHours(current?.warnMinutes ?? 60));
  const [agreed, setAgreed] = useState(current?.agreed ?? "");
  const target = (times: Times) => ({ ...(asMinutes(times.respond) !== undefined ? { respondMinutes: asMinutes(times.respond) } : {}), ...(asMinutes(times.resolve) !== undefined ? { resolveMinutes: asMinutes(times.resolve) } : {}) });
  return (
    <form
      className="grid gap-4 border-t border-border pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({
            companyId,
            contractId,
            version: current?.version ?? 0,
            targets: { normal: target(normal), urgent: target(urgent) },
            calendar: kind === "always" ? { kind } : { kind: "hours", days: days.map(Number).sort(), startMinute: from ? toMinute(from) : -1, endMinute: to ? toMinute(to) || 1440 : -1 },
            pauseForClient: pause,
            automaticCounts: automatic,
            warnMinutes: asMinutes(warn) ?? 0,
            agreed,
          });
          onDone();
        });
      }}
    >
      <p className="text-sm text-muted-foreground">Enter only what the contract says. A time you leave empty has no deadline, so nothing is ever called late for it.</p>
      {(
        [
          ["Usual requests", normal, setNormal],
          ["Urgent requests", urgent, setUrgent],
        ] as const
      ).map(([label, times, set]) => (
        <fieldset key={label} className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium text-strong">{label}</legend>
          <Field label="Respond within, in hours">
            <TextInput inputMode="decimal" value={times.respond} onChange={(event) => set({ ...times, respond: event.target.value })} />
          </Field>
          <Field label="Resolve within, in hours">
            <TextInput inputMode="decimal" value={times.resolve} onChange={(event) => set({ ...times, resolve: event.target.value })} />
          </Field>
        </fieldset>
      ))}
      <Field label="Hours the contract counts">
        <Select
          value={kind}
          onValueChange={(next) => setKind((next as "always" | "hours") ?? "")}
          options={[
            { value: "hours", label: "Only some days and hours" },
            { value: "always", label: "Every hour, day and night" },
          ]}
        />
      </Field>
      {kind === "hours" ? (
        <div className="grid gap-3">
          <ChoiceChips aria-label="Days the contract counts" options={DAYS.map((label, day) => ({ value: String(day), label }))} value={days} onValueChange={(next) => setDays([...next])} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <TextInput type="time" value={from} onChange={(event) => setFrom(event.target.value)} required />
            </Field>
            <Field label="To">
              <TextInput type="time" value={to} onChange={(event) => setTo(event.target.value)} required />
            </Field>
          </div>
        </div>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox className="mt-0.5" checked={pause} onCheckedChange={setPause} /> The clock stops while you wait for the client
      </label>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox className="mt-0.5" checked={automatic} onCheckedChange={setAutomatic} /> A message sent automatically counts as a response
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tell us before a deadline, in hours">
          <TextInput inputMode="decimal" value={warn} onChange={(event) => setWarn(event.target.value)} />
        </Field>
        <Field label="Where the contract says so">
          <TextInput value={agreed} onChange={(event) => setAgreed(event.target.value)} placeholder="Exhibit B, section 3" maxLength={200} required />
        </Field>
      </div>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!kind || !agreed.trim()}>
          Save the times
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

const WORDS = { none: "Not promised", running: "Due", paused: "Clock stopped", met: "On time", late: "Late", missed: "Overdue" } as const;
const TONE = { none: "neutral", running: "neutral", paused: "neutral", met: "success", late: "warning", missed: "danger" } as const;

function Promise_({ label, standing, timezone }: { label: string; standing: Standing; timezone: string }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {standing.state === "none" ? <span className="text-xs text-muted-foreground">not promised</span> : <Chip tone={TONE[standing.state]}>{standing.state === "running" && standing.due ? `Due ${when(standing.due, timezone)}` : WORDS[standing.state]}</Chip>}
    </span>
  );
}

function Request({ row, timezone }: { row: Data["requests"][number]; timezone: string }) {
  const { companyId } = useCompany();
  const record = useMutation(api.commercialCommitments.recordResponse);
  const { busy, error, run } = useRun();
  const [saying, setSaying] = useState(false);
  const [how, setHow] = useState("");
  return (
    <li className="grid gap-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0">
        <Link href={recordHref("careRequest", row.requestId)} className="font-medium text-strong underline-offset-4 hover:underline">
          {row.summary}
        </Link>
        <p className="text-xs text-muted-foreground">
          {row.site} · {when(row.openedAt, timezone)}
          {row.urgent ? " · urgent" : ""} · {row.status}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5">
        <Promise_ label="Response" standing={row.respond} timezone={timezone} />
        <Promise_ label="Resolution" standing={row.resolve} timezone={timezone} />
      </div>
      {row.respondedAt === null && !row.closed && row.respond.state !== "none" ? (
        saying ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => (await record({ companyId, clockId: row.id, at: Date.now(), how }), setSaying(false)));
            }}
          >
            <Field label="How were they answered just now?">
              <TextInput value={how} onChange={(event) => setHow(event.target.value)} placeholder="By phone" maxLength={200} required />
            </Field>
            <Button type="submit" size="sm" variant="primary" loading={busy}>
              Record it
            </Button>
          </form>
        ) : (
          <Button size="sm" variant="outline" className="w-fit" onClick={() => setSaying(true)}>
            We answered them
          </Button>
        )
      ) : null}
      <FormError message={error} />
      <details>
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">What happened, and when</summary>
        <ol className="mt-2 grid gap-1 text-xs">
          {row.log.map((entry, index) => (
            <li key={index}>
              <span className="text-muted-foreground">{when(entry.at, timezone)}:</span> {entry.text}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

const promised = (label: string, target: Current["targets"]["normal"]) => {
  const parts = [target.respondMinutes !== undefined ? `respond within ${lengthWords(target.respondMinutes)}` : null, target.resolveMinutes !== undefined ? `resolve within ${lengthWords(target.resolveMinutes)}` : null].filter(Boolean);
  return parts.length ? `${label}: ${parts.join(", ")}` : `${label}: no time promised`;
};

/** On the contract's page. Nothing at all until the feature is released. */
export function ContractCommitments({ contractId }: { contractId: Id<"serviceContracts"> }) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useQuery(api.commercialCommitments.forContract, { companyId, contractId, asOf: Math.floor(now / 60_000) * 60_000 });
  const stop = useMutation(api.commercialCommitments.end);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  if (!data?.allowed) return null;
  const current = data.current;
  return (
    <Panel title="Response and resolution times">
      <div className="grid gap-3">
        {current && !current.ended ? (
          <div className="text-sm">
            <p>{promised("Usual requests", current.targets.normal)}.</p>
            <p>{promised("Urgent requests", current.targets.urgent)}.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Time is {hoursWords(current.calendar)}. {current.pauseForClient ? "It stops while you wait for the client." : "It keeps running while you wait for the client."} From {current.agreed}.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{current ? "New requests aren't timed any more." : "No times are recorded, so requests aren't timed and nothing is called late."}</p>
        )}
        {data.owner && editing ? <Edit contractId={contractId} current={current} onDone={() => setEditing(false)} /> : null}
        {data.owner && !editing ? (
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {current ? "Change the times" : "Enter the contract's times"}
            </Button>
            {current && !current.ended ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => void (await stop({ companyId, contractId, version: current.version })))}>
                Stop timing new requests
              </Button>
            ) : null}
          </span>
        ) : null}
        <FormError message={error} />
        {data.requests.length ? (
          <ul className="divide-y divide-border border-t border-border pt-3" aria-label="Client requests against these times">
            {data.requests.map((row) => (
              <Request key={row.id} row={row} timezone={data.timezone} />
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
