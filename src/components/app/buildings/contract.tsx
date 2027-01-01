"use client";

/**
 * A building's contract: the price an Owner sees, when it ends, and what Retention does about that. Deciding to renew records the
 * decision and stops the reminders. It changes no price, visit or agreement, and tells the client nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Side } from "@/components/app/agreements/look";
import { AgreementsForRecord } from "@/components/app/agreements/record";
import { Box, FIGURE, H2, Small } from "@/components/app/clients/look";
import type { Detail } from "@/components/app/clients/properties";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { CalendarIcon, CircleDollarSign, ListChecks } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { usd } from "@/lib/app/agreement-words";
import { firstName, plural } from "@/lib/app/building-words";
import { CADENCE_LABELS, CLIENTS_PATH } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { partHref } from "./doors";
import { Agent, AgentLine, Flow, pic, Row, type Stop } from "./look";
import { Pick } from "./panels";
import { column, Go, PartPage, two, type Site } from "./site";

type Renewal = NonNullable<FunctionReturnType<typeof api.commercialBilling.renewal>>;
export type Term = NonNullable<Renewal["view"]>;

const atNoon = (date: string) => Date.parse(`${date}T12:00:00Z`);
export const endWords = (date: string, short = false) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: short ? "short" : "long", day: "numeric" }).format(new Date(atNoon(date)));
const fullDate = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(atNoon(date)));
/** Whether it is close enough to its end that someone should decide now. */
export const needsDeciding = (term: Pick<Term, "decision" | "daysLeft" | "reminderDays"> | null | undefined) => Boolean(term && !term.decision && term.daysLeft >= 0 && term.daysLeft <= Math.max(0, ...term.reminderDays));
export const leftSays = (days: number) => (days < 0 ? `${plural(-days, "day")} ago` : days === 0 ? "Today" : `${plural(days, "day")} left`);

/** Retention's reminders to the end of a term: gone, still ahead, or stopped by a decision. */
export function termStops(term: Term): Stop[] {
  const end: Stop = { key: "end", picture: term.daysLeft < 0 ? pic.done : pic.ahead, label: `${term.renewsItself ? "Renews" : term.daysLeft < 0 ? "Ended" : "Ends"} ${endWords(term.endsOn, true)}`, at: term.daysLeft < 0 ? "done" : "next" };
  if (term.decision) return [{ key: "decided", picture: pic.person(term.decision.by), label: term.decision.words, under: firstName(term.decision.by), at: "done" }, end];
  return [
    ...[...term.reminderDays]
      .sort((a, b) => b - a)
      .slice(0, 4)
      .map((days): Stop => {
        const date = new Date(atNoon(term.endsOn) - days * 86_400_000).toISOString().slice(0, 10);
        return { key: `${days}`, picture: pic.count(String(days)), label: endWords(date, true), under: "days left", at: term.daysLeft <= days ? "done" : "next" };
      }),
    end,
  ];
}

export function Contract({ site }: { site: Site }) {
  const { companyId, supervisor } = useCompany();
  const { view, client } = site;
  const contract = view.contract;
  const scope = useQuery(api.commercialContracts.forSetup, contract ? { companyId, setupId: contract.setupId } : "skip");
  const contractId = scope?._id;
  const list = useQuery(api.commercialBilling.contracts, contract && !supervisor ? { companyId } : "skip");
  const renewal = useQuery(api.commercialBilling.renewal, contractId && !supervisor ? { companyId, contractId } : "skip");
  const [open, setOpen] = useState<"decide" | "plan" | null>(null);
  const row = list?.allowed ? list.rows.find((item) => item.setupId === contract?.setupId) : undefined;
  const term = renewal?.view ?? null;
  const fee = row?.fee?.cents ?? null;
  const tasks = scope?.sites.find((item) => item.key === contract?.siteKey)?.tasks.length ?? 0;
  const until = term ? (term.daysLeft < 0 ? `Ended ${endWords(term.endsOn)}.` : fee !== null ? `${usd(fee)} a month, until ${endWords(term.endsOn)}.` : `Runs until ${endWords(term.endsOn)}.`) : null;
  const title = !contract ? "No contract here yet." : contract.status !== "active" ? "Agreed, not started yet." : (until ?? (fee !== null ? `${usd(fee)} a month.` : "Service is running."));
  return (
    <PartPage site={site} at="contract" title={title} tell={{ agent: "retention", chips: contract ? ["Should we renew this one?", "How is this building doing?"] : ["What do we do for them now?", "How is this building doing?"] }}>
      <div className={two}>
        <div className={column}>
          {contract ? (
            <Box trace label="The contract" className="flex flex-wrap items-center gap-6">
              <Paper figure={fee !== null ? usd(fee) : null} />
              <div className="min-w-0 flex-1 basis-52">
                <H2>{contract.title}</H2>
                <Small className="mt-1">
                  {contract.status !== "active" ? "Service hasn’t started at every site." : term ? `${term.renewsItself ? "Renews by itself" : "Ends"} ${fullDate(term.endsOn)}. ${term.renewsItself ? "The agreement says so, unless someone gives notice." : "Selestial reminds you and renews nothing."}` : renewal && !term ? "It runs month to month, with no end date." : "Service is running under this contract."}
                </Small>
                {term ? <Small>{term.from === "agreement" ? "The date is from the signed agreement." : "The date is counted from the first day of service."}</Small> : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  {term && renewal?.canManage ? (
                    <Button variant={term.decision ? "outline" : "primary"} size="lg" onClick={() => setOpen("decide")}>
                      {term.decision ? "Decide again" : "Decide about renewing"}
                    </Button>
                  ) : null}
                  {supervisor ? null : <Go href={`/app/agents/sales/setups/${contract.setupId}`} size="lg">Open the contract</Go>}
                </div>
              </div>
            </Box>
          ) : (
            <Box trace label="No contract" className="flex flex-wrap items-center gap-x-5 gap-y-4">
              <Agent agent="sales" className="size-12" />
              <div className="min-w-0 flex-1 basis-52">
                <H2>Sales can write one</H2>
                <Small>A contract starts when the client accepts a proposal.</Small>
              </div>
              {supervisor ? null : <Go href="/app/agents/sales/new?mode=proposal&from=clients" variant="primary" size="lg">Write a bid</Go>}
            </Box>
          )}
          {client ? <Agreements id={site.place.propertyId} /> : null}
        </div>
        <div className={column}>
          {term ? (
            <Box label="Retention" className="grid gap-5 p-4.5 @2xl/main:p-5">
              <AgentLine agent="retention" title={term.decision ? "You’ve decided, so it stops reminding you" : term.reminderDays.length ? "Reminds you until you decide" : "No reminders are set"} tone={term.decision ? "clear" : needsDeciding(term) ? "you" : "wait"} state={needsDeciding(term) ? "Needs you" : undefined} as="h2" />
              <Flow stops={termStops(term)} label="The reminders before it ends" />
              {[term.owner && !term.decision ? `${term.owner.name} decides.` : null, term.note, term.decision?.note].filter(Boolean).map((words) => (
                <Small key={words}>{words}</Small>
              ))}
              {renewal?.canManage ? (
                <Button variant="ghost" size="sm" className="-ml-3 justify-self-start pointer-coarse:h-11" onClick={() => setOpen("plan")}>
                  Change the reminders
                </Button>
              ) : null}
            </Box>
          ) : null}
          {view.plans.map((plan) => (
            <Row key={plan.id} icon={CalendarIcon} title={plan.label} detail={plan.status === "active" ? "The plan" : `The plan, ${plan.status}`} href={partHref(site.place, "shifts")} />
          ))}
          {client ? <Services detail={client.detail} /> : null}
          {tasks ? <Row icon={ListChecks} title={`${plural(tasks, "task")} promised`} detail="What gets done, and when" href={partHref(site.place, "work")} /> : null}
          {contract && !supervisor ? <Row picture={<Agent agent="retention" className="size-10" />} title="Every contract" detail="The ones to decide first" href={`${CLIENTS_PATH}/contracts`} /> : null}
        </div>
      </div>
      {contractId && term && renewal ? (
        <>
          <Decide open={open === "decide"} contractId={contractId} term={term} fee={fee} onClose={() => setOpen(null)} />
          <Reminders open={open === "plan"} contractId={contractId} term={term} members={renewal.members} onClose={() => setOpen(null)} />
        </>
      ) : null}
    </PartPage>
  );
}

const Paper = ({ figure }: { figure: string | null }) => (
  <span aria-hidden className="hidden h-40 w-31 -rotate-2 content-start gap-2 rounded-xl bg-white p-4 shadow-[0_0_0_1px_rgb(33_26_53/.08),0_18px_26px_-16px_rgb(33_26_53/.3)] @md/main:grid dark:bg-[#221e31]">
    <span className={cn("text-2xl font-semibold tracking-[-0.05em]", FIGURE)}>{figure ?? "Contract"}</span>
    <span className="h-1.5 w-16 rounded-full bg-later-soft dark:bg-brand-500/40" />
    <span className="h-1.5 w-20 rounded-full bg-[#e9e2fb] dark:bg-brand-500/25" />
    <span className="h-1.5 w-12 rounded-full bg-[#e9e2fb] dark:bg-brand-500/25" />
  </span>
);

export const Agreements = ({ id }: { id: string }) => (
  <Box className="empty:hidden">
    <AgreementsForRecord table="properties" id={id} title="Agreements for this building" />
  </Box>
);

/** Service set up on the place itself, and any price that is only for it. */
export function Services({ detail }: { detail: Detail }) {
  return (
    <>
      {detail.plans.map((plan) => (
        <Row key={plan.id} icon={CalendarIcon} title={`${plan.service}${plan.priceCents !== null ? `, ${usd(plan.priceCents)}` : ""}`} detail={`${plan.kind === "standing" ? "Standing arrangement" : plan.cadence ? CADENCE_LABELS[plan.cadence] : "Recurring"}, ${plan.state === "active" ? "running" : plan.state === "setup" ? "being set up" : plan.state}`} />
      ))}
      {detail.prices.map((row) => (
        <Row key={row.id} icon={CircleDollarSign} title={`${row.service}, ${usd(row.baseCents)}`} detail={["This building’s own price", row.untilWords].filter(Boolean).join(". ")} href={`/app/services/${row.serviceId}`} />
      ))}
    </>
  );
}

const CHOICES = [
  { id: "renew", title: "Renew it", detail: "The same terms, with a new date" },
  { id: "change", title: "Change it", detail: "A new price or new tasks" },
  { id: "end", title: "Let it end", detail: "" },
] as const;
type Kind = (typeof CHOICES)[number]["id"];

/** 7.19 What to do when the term ends. It is recorded, and Retention stops reminding you. */
export function Decide({ open, contractId, term, fee, onClose }: { open: boolean; contractId: Id<"serviceContracts">; term: Term; fee: number | null; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="Renew this contract?" lead={[fee !== null ? `${usd(fee)} a month.` : null, `${term.renewsItself ? "Renews" : "Ends"} ${fullDate(term.endsOn)}.`].filter(Boolean).join(" ")}>
      {open ? <DecideForm contractId={contractId} term={term} onDone={onClose} /> : null}
    </Side>
  );
}
function DecideForm({ contractId, term, onDone }: { contractId: Id<"serviceContracts">; term: Term; onDone: () => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.commercialBilling.decideRenewal);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<Kind | null>((term.decision?.kind as Kind | undefined) ?? null);
  const [note, setNote] = useState(term.decision?.note ?? "");
  const send = (decision: Kind | null) =>
    void run(async () => {
      await decide({ companyId, contractId, endsOn: term.endsOn, decision, note });
      onDone();
    });
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (kind) send(kind);
      }}
    >
      <div role="radiogroup" aria-label="What to do" className="grid gap-2">
        {CHOICES.map((row) => (
          <Pick key={row.id} on={kind === row.id} onPick={() => setKind(row.id)} title={row.title} detail={row.detail || `The last visit is by ${endWords(term.endsOn)}`} />
        ))}
      </div>
      <Field label="A note (optional)">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
      </Field>
      <Row picture={<Agent agent="retention" className="size-10" />} title="Retention stops reminding you" detail="No price, visit or agreement changes by itself, and the client isn’t told. New terms need their own proposal or agreement." />
      <FormError message={error} />
      <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!kind} className="w-full">
        Save my decision
      </Button>
      {term.decision ? (
        <Button variant="ghost" size="lg" disabled={busy} onClick={() => send(null)}>
          Take back the decision
        </Button>
      ) : null}
    </form>
  );
}

function Reminders({ open, contractId, term, members, onClose }: { open: boolean; contractId: Id<"serviceContracts">; term: Term; members: Renewal["members"]; onClose: () => void }) {
  return (
    <Side open={open} onClose={onClose} title="When Retention reminds you" lead="Only your company sees these.">
      {open ? <RemindersForm contractId={contractId} term={term} members={members} onDone={onClose} /> : null}
    </Side>
  );
}
function RemindersForm({ contractId, term, members, onDone }: { contractId: Id<"serviceContracts">; term: Term; members: Renewal["members"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialBilling.planRenewal);
  const { busy, error, run } = useRun();
  const [days, setDays] = useState(term.reminderDays.join(", "));
  const [owner, setOwner] = useState<string>(term.owner?.id ?? "");
  const [note, setNote] = useState(term.note ?? "");
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, contractId, endsOn: term.endsOn, reminderDays: days.split(/[,\s]+/).filter(Boolean).map(Number), ownerId: (owner || null) as Id<"members"> | null, note });
          onDone();
        });
      }}
    >
      <Field label="Days before the end" hint="Separate them with commas.">
        <TextInput value={days} onChange={(event) => setDays(event.target.value)} inputMode="numeric" />
      </Field>
      <Field label="Who decides">
        <Select value={owner} onValueChange={(next) => setOwner(next ?? "")} placeholder="Nobody named" emptyLabel="Nobody named" options={members.map((row) => ({ value: row.id as string, label: row.name }))} />
      </Field>
      <Field label="A note for the reminder (optional)">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
        Save
      </Button>
    </form>
  );
}
