"use client";

/**
 * Agent conversations, part of Activity: every piece of work the agents did together that this person may see, with who
 * owes the next step. Opening one shows it beside the list, or on a phone in its place. The same conversation has one
 * address wherever it is linked from (a chat, a record, a notice), so it is never two rows.
 */
import { usePaginatedQuery, useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { AGENT_NAME, type AgentId } from "@/components/app/agent";
import { RecordBeside } from "@/components/app/records/beside";
import { EmptyState } from "@/components/app/agentic/empty";
import { ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { canManage, useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";
import { ConversationDetail } from "./detail";
import { ConversationButton } from "./parts";
import { SINCE, VIEWS, type Since, type View } from "./words";

const PAGE = 20;
const EMPTY: Record<View, { title: string; detail: string }> = {
  needs_you: { title: "Nothing needs you", detail: "When an agent needs a detail or a decision from you, it shows here first." },
  waiting: { title: "Nothing is waiting", detail: "Work that waits for another agent, a customer or a date shows here with who goes next." },
  active: { title: "No agents are working together right now", detail: "When one agent asks another, it shows here while they work on it." },
  resolved: { title: "Nothing resolved yet", detail: "Finished conversations stay here with their outcome and what it rests on." },
  all: { title: "No agent conversations yet", detail: "Ask an agent something that needs another one, for example whether the schedule has room for a regular clean. What they ask and answer shows here." },
};

/** A filter kept in the address, so a link opens the same list. */
function useAddress<T extends string>(name: string, allowed: readonly T[], fallback: T): [T, (next: T) => void] {
  const params = useSearchParams();
  const found = params.get(name) as T | null;
  const [value, setValue] = useState<T>(found && allowed.includes(found) ? found : fallback);
  return [
    value,
    (next) => {
      setValue(next);
      const url = new URL(window.location.href);
      if (next === fallback) url.searchParams.delete(name);
      else url.searchParams.set(name, next);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    },
  ];
}

const recordOf = (value: string | null): { table: string; id: string } | null => {
  const [table, id] = (value ?? "").split(":");
  return table && id ? { table, id } : null;
};

export function AgentConversations() {
  const { companyId, role } = useCompany();
  const params = useSearchParams();
  const { openId, open, close } = useOpenRecord();
  const status = useQuery(api.agentCollab.status, { companyId });
  const counts = useStableQuery(api.agentCollab.counts, { companyId });
  const [chosenView, setView] = useAddress<View>("view", VIEWS.map((row) => row.id), "all");
  const [agent, setAgent] = useState<Agent | null>((params.get("agent") as Agent | null) ?? null);
  const [since, setSince] = useState<Since>("any");
  // Worked out when it is chosen, so the list doesn't ask again every second.
  const [from, setFrom] = useState<number | null>(null);
  const [record, setRecord] = useState<{ table: string; id: string } | null>(() => recordOf(params.get("record")));
  const [search, setSearch] = useListSearch();
  const words = search.trim();
  const { results, status: loading, loadMore } = usePaginatedQuery(
    api.agentCollab.list,
    { companyId, ...(chosenView === "all" ? {} : { view: chosenView }), ...(agent ? { agent } : {}), ...(record ? { record } : {}), ...(from !== null ? { since: from } : {}), ...(words ? { search: words } : {}) },
    { initialNumItems: PAGE },
  );
  // A page can hold only rows the filters leave out: the next one is read instead of showing an empty list.
  const hunting = results.length === 0 && loading === "CanLoadMore";
  useEffect(() => {
    if (hunting) loadMore(PAGE);
  }, [hunting, loadMore]);
  const filtered = Boolean(words || agent || record || since !== "any");
  const clear = () => {
    setSearch("");
    setAgent(null);
    setSince("any");
    setFrom(null);
    setRecord(null);
  };
  const known = new Map<string, string>(results.flatMap((row) => (row.record ? [[`${row.record.table}:${row.record.id}`, row.record.label] as const] : [])));
  const recordKey = record ? `${record.table}:${record.id}` : null;
  if (recordKey && !known.has(recordKey)) known.set(recordKey, "The record you came from");
  const count = (view: View) => (counts && view !== "all" && view !== "resolved" ? `${counts[view]}${counts.more ? "+" : ""}` : undefined);
  // On a phone an open conversation is the whole page: the list's own controls come back with the list.
  const listOnly = openId ? "hidden @4xl/main:block" : undefined;
  return (
    <>
      <div className={listOnly}>
        <PageHeader title="Agent conversations" lead={canManage(role) ? "What your agents asked each other, what they checked, and who goes next." : "What agents asked each other for your own requests, and who goes next."} />
      </div>
      <div className="grid gap-4">
        <div className={openId ? "hidden gap-4 @4xl/main:grid" : "grid gap-4"}>
          {status && !status.on ? (
            <p className="flex items-start gap-2 rounded-2xl border border-border bg-muted/40 px-4 py-3 text-sm text-strong">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              {status.why} {status.rolledOut ? "Open questions are kept here and go on when it is switched on again." : ""}
            </p>
          ) : null}
          <ListToolbar
            views={<ViewTabs label="Conversations to show" value={chosenView} onChange={setView} views={VIEWS.map((row) => ({ ...row, count: count(row.id) }))} />}
            search={<ListSearch label="Search agent conversations" placeholder="Search what was asked" value={search} onChange={setSearch} />}
          />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filters">
            <Select aria-label="Agent" value={agent} onValueChange={(value) => setAgent(value as Agent | null)} emptyLabel="Every agent" placeholder="Every agent" options={(Object.keys(AGENT_NAME) as AgentId[]).filter((id) => id !== "prospector").map((id) => ({ value: id, label: AGENT_NAME[id] }))} className="min-h-9 w-auto py-1.5" />
            <Select aria-label="Record" value={recordKey} onValueChange={(value) => setRecord(recordOf(value))} emptyLabel="Any record" placeholder="Any record" options={[...known.entries()].map(([value, label]) => ({ value, label }))} className="min-h-9 w-auto max-w-64 py-1.5" />
            <Select
              aria-label="Last changed"
              value={since}
              onValueChange={(value) => {
                const next = SINCE.find((row) => row.value === value) ?? SINCE[0];
                setSince(next.value);
                setFrom(next.ms === null ? null : Date.now() - next.ms);
              }}
              options={SINCE.map(({ value, label }) => ({ value, label }))}
              className="min-h-9 w-auto py-1.5"
            />
            {filtered ? (
              <Button size="sm" variant="ghost" onClick={clear}>
                Clear filters
              </Button>
            ) : null}
          </div>
        </div>
        <RecordBeside back="Agent conversations"
          wide
          openId={openId}
          label="Agent conversation"
          onClose={close}
          record={openId ? <ConversationDetail conversationId={openId} /> : null}
          list={
            loading === "LoadingFirstPage" || (results.length === 0 && loading !== "Exhausted") ? (
              <div className="grid gap-3" aria-busy="true" aria-label="Loading agent conversations">
                <Skeleton className="h-24 rounded-2xl" />
                <Skeleton className="h-24 rounded-2xl" />
                <Skeleton className="h-24 rounded-2xl" />
              </div>
            ) : results.length ? (
              <div className="grid gap-3">
                <ul className="grid gap-2.5" aria-label="Agent conversations">
                  {results.map((row) => (
                    <li key={row.id}>
                      <ConversationButton row={row} selected={row.id === openId} onOpen={open} />
                    </li>
                  ))}
                </ul>
                {loading !== "Exhausted" ? (
                  <Button size="sm" variant="outline" className="w-fit" loading={loading === "LoadingMore"} onClick={() => loadMore(PAGE)}>
                    Show more
                  </Button>
                ) : null}
              </div>
            ) : filtered ? (
              <NoMatches detail="No agent conversation matches the search and filters." onClear={clear} />
            ) : (
              <EmptyState caughtUp={chosenView === "needs_you"} title={EMPTY[chosenView].title} detail={EMPTY[chosenView].detail} />
            )
          }
        />
      </div>
    </>
  );
}
