"use client";

/**
 * Recovery: every service concern and first-service follow-through, from the report to the outcome. A
 * short-term rental's open issue is ordered by the guest's arrival. A person can open a case from a
 * conversation, an inspection or a report, always linked to the service it is about.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { AddMenu, ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { CaseDrawer } from "./drawer";
import { CaseRow, NoneYet, Rows, SmallHeadline } from "./rows";
import { useCaseParam, type CaseCard, plural } from "./shared";
import { Checkbox, customerOption, SearchableSelect, Select } from "@/components/ui/selection";

function NewCase({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: (id: string) => void }) {
  const { companyId } = useCompany();
  const customers = useQuery(api.customers.list, open ? { companyId } : "skip");
  const [customerId, setCustomerId] = useState("");
  const sources = useQuery(api.retentionAgent.caseSources, customerId ? { companyId, customerId: customerId as Id<"customers"> } : "skip");
  const create = useMutation(api.retentionAgent.openCase);
  const { busy, error, run } = useRun();
  const [jobId, setJobId] = useState("");
  const [origin, setOrigin] = useState<"conversation" | "inspection" | "staff">("conversation");
  const [description, setDescription] = useState("");
  const [cleaner, setCleaner] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Open a case" description="Record what was reported, linked to the service it is about. Retention gathers that visit's record and prepares a first step for you to review.">
      <div className="grid gap-3">
        <Field label="Client">
          <SearchableSelect value={customerId} onValueChange={(next) => (setCustomerId(next ?? ""), setJobId(""))} options={(customers ?? []).map(customerOption)} loading={customers === undefined} placeholder="Search clients by name, email or phone" />
        </Field>
        <Field label="The service this is about" hint={customerId && sources && !sources.visits.length ? "No completed visit is on record for this customer." : "A case about a visit can read its scope, checklist and photos."}>
          <Select value={jobId} onValueChange={(next) => setJobId(next ?? "")} options={[...((sources?.visits ?? [])?.map((row) => ({ value: row.id, label: row.label })) ?? [])]} emptyLabel="Not about one visit" placeholder="Not about one visit" disabled={!sources} searchable="auto" />
        </Field>
        <Field label="How it reached you">
          <Select value={origin} onValueChange={(next) => setOrigin((next ?? "") as typeof origin)} options={[{ value: "conversation", label: "A conversation with the customer" }, { value: "inspection", label: "An inspection" }, { value: "staff", label: "A report from the team" }]} />
        </Field>
        <Field label="What was reported" hint="In the customer's words where you can. Name the room or task.">
          <TextArea rows={4} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <Checkbox className="mt-1" checked={cleaner} onCheckedChange={(checked) => setCleaner(checked)} />
          <span>The customer asked for a different cleaner.</span>
        </label>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!customerId || !description.trim()}
            onClick={() =>
              void run(async () => {
                const result = await create({ companyId, customerId: customerId as Id<"customers">, ...(jobId ? { jobId: jobId as Id<"jobs"> } : {}), description, origin, wantsDifferentCleaner: cleaner });
                setDescription("");
                onClose();
                onOpened(result.caseId);
              })
            }
          >
            Open the case
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** What the search box looks through on a case: the customer, the property, what happened and the kind of case. */
export function recoveryMatches(card: Pick<CaseCard, "customer" | "property" | "happened" | "kindWords">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [card.customer, card.property, card.happened, card.kindWords].filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function RetentionRecoveryScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useCaseParam();
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<"open" | "closed">("open");
  const [query, setQuery] = useListSearch();
  const cases = useStableQuery(api.retentionAgent.cases, now ? { companyId, asOf: now, view: "recovery" } : "skip");
  const closed = useStableQuery(api.retentionAgent.cases, now ? { companyId, asOf: now, view: "closed" } : "skip");
  const done = closed ? closed.filter((card) => card.kind === "recovery" || card.kind === "follow_through") : undefined;
  const list = view === "open" ? cases : done;
  const shown = (list ?? []).filter((card) => recoveryMatches(card, query));
  const waiting = (cases ?? []).filter((card) => card.kind === "recovery").length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <SmallHeadline page="/app/agents/retention/recovery" title={!cases ? "Reading the cases." : waiting ? `${plural(waiting, "concern")} still open.` : "No concern is open."} actions={<AddMenu actions={[{ label: "Open a case", onSelect: () => setAdding(true) }]} />} />
      <ListToolbar
        views={
          <ViewTabs
            label="Recovery cases"
            value={view}
            onChange={setView}
            views={[
              { id: "open", label: "Open", count: cases?.length },
              { id: "closed", label: "Closed in the last 90 days", count: done?.length },
            ]}
          />
        }
        search={<ListSearch label="Search recovery cases" placeholder="Search client, property or what happened" value={query} onChange={setQuery} />}
      />
      <section aria-label={view === "open" ? "Open cases" : "Closed in the last 90 days"} className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {!list ? (
          <Skeleton className="h-40 rounded-xl" />
        ) : shown.length ? (
          <Rows>
            {shown.map((card) => (
              <CaseRow key={card.caseId} card={card} now={now} timezone={timezone} onOpen={open} checkInAt={view === "open" ? card.checkInAt : undefined} status />
            ))}
          </Rows>
        ) : list.length ? (
          <NoMatches detail={`No ${view === "open" ? "open" : "recently closed"} case matches "${query.trim()}".`} onClear={() => setQuery("")} />
        ) : view === "open" ? (
          <NoneYet title="Nothing to put right" detail="A case opens when a customer describes an issue in their feedback, texts about a problem, or a person records one here. It is always linked to the service it is about." action={<Button size="sm" variant="outline" onClick={() => setAdding(true)}>Open a case</Button>} />
        ) : (
          <NoneYet title="Nothing has closed yet" detail="Each closed case keeps its outcome as it actually was: confirmed by the customer, completed without their answer, or unknown." />
        )}
        <p className="text-[13px] text-muted-foreground">A correction that was carried out is not a recovered relationship until the customer says so.</p>
      </section>
      <NewCase open={adding} onClose={() => setAdding(false)} onOpened={open} />
      <CaseDrawer id={openId} onClose={close} />
    </div>
  );
}
