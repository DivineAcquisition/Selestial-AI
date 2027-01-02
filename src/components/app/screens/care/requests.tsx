"use client";

/**
 * Every client request, searchable and filterable: who, which property and visit, what it is, where it stands,
 * how urgent it is, who has it, what happens next and when the client last heard. Opening one shows the
 * conversation beside its context.
 */
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { RecordBeside } from "@/components/app/records/beside";
import { ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { Select } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { CARE_LEAD } from "./overview";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { RequestWorkspaceBody } from "./request-workspace";
import { RequestCard } from "./shared";

type StatusFilter = "open" | "closed" | "new" | "in_progress" | "waiting_customer" | "waiting_team" | "waiting_owner" | "resolved" | "closed_no_action";
const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "open", label: "All open" },
  { value: "waiting_owner", label: "Waiting for you" },
  { value: "waiting_customer", label: "Waiting for client" },
  { value: "waiting_team", label: "Waiting for team" },
  { value: "in_progress", label: "In progress" },
  { value: "new", label: "New" },
  { value: "closed", label: "All closed" },
  { value: "resolved", label: "Resolved" },
  { value: "closed_no_action", label: "Closed without action" },
];
/** The views most people want, as tabs. A finer status from a link (`?status=resolved`) gets its own tab. */
const MAIN_VIEWS: StatusFilter[] = ["open", "waiting_owner", "waiting_customer", "waiting_team", "closed"];

export function CareRequestsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  // `?open=<request>` opens it beside the list; `?request=` is the older name, still read.
  const { openId, open, close } = useOpenRecord({ legacy: "request" });
  const initial = (params.get("status") as StatusFilter | null) ?? "open";
  const [status, setStatus] = useState<StatusFilter>(STATUS_OPTIONS.some((o) => o.value === initial) ? initial : "open");
  const [category, setCategory] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<"normal" | "high" | "urgent" | null>(null);
  const [search, setSearch] = useListSearch();
  const views = STATUS_OPTIONS.filter((o) => MAIN_VIEWS.includes(o.value) || o.value === status).map((o) => ({ id: o.value, label: o.label }));
  const filtered = Boolean(search.trim() || category || urgency);
  const list = useStableQuery(api.clientCare.list, { companyId, status, ...(category ? { category: category as never } : {}), ...(urgency ? { urgency } : {}), ...(search.trim() ? { search: search.trim() } : {}) });
  return (
    <>
      <PageHeader title="Requests" lead={CARE_LEAD} />
      <div className="grid gap-4">
        <ListToolbar
          views={<ViewTabs label="Request status" value={status} onChange={setStatus} views={views} />}
          search={<ListSearch label="Search requests" placeholder="Client, contact, property or words" value={search} onChange={setSearch} />}
          filters={
            <>
              <Select aria-label="Type" value={category} onValueChange={setCategory} emptyLabel="Every type" placeholder="Every type" options={(list?.categories ?? []).map((c) => ({ value: c.id, label: c.words }))} className="min-h-9 w-auto py-1.5" />
              <Select aria-label="Urgency" value={urgency} onValueChange={(value) => setUrgency(value as typeof urgency)} emptyLabel="Any urgency" placeholder="Any urgency" options={[{ value: "urgent", label: "Urgent" }, { value: "high", label: "Soon" }, { value: "normal", label: "Normal" }]} className="min-h-9 w-auto py-1.5" />
            </>
          }
        />
        <RecordBeside back="Requests"
          wide
          openId={openId}
          label="Client request"
          onClose={close}
          record={openId ? <RequestWorkspaceBody requestId={openId as Id<"careRequests">} /> : null}
          list={
            list === undefined ? (
              <div className="grid gap-3" aria-busy="true" aria-label="Loading requests">
                <Skeleton className="h-28 rounded-2xl" />
                <Skeleton className="h-28 rounded-2xl" />
              </div>
            ) : list.rows.length ? (
              <div className="grid gap-3" role="list" aria-label="Requests">
                {list.rows.map((card) => (
                  <div role="listitem" key={card.id}>
                    <RequestCard card={card} now={now} timezone={timezone} onOpen={open} selected={card.id === openId} />
                  </div>
                ))}
              </div>
            ) : (
              filtered ? (
                <NoMatches
                  detail={`No request in "${STATUS_OPTIONS.find((o) => o.value === status)?.label.toLowerCase()}" matches the search and filters.`}
                  onClear={() => {
                    setSearch("");
                    setCategory(null);
                    setUrgency(null);
                  }}
                />
              ) : (
                <EmptyState title={status === "open" ? "No open requests" : `No requests in "${STATUS_OPTIONS.find((o) => o.value === status)?.label.toLowerCase()}"`} detail="A request is opened when a client texts the company's number or emails the Care & Retention inbox. Every message also stays in the shared Inbox." />
              )
            )
          }
        />
      </div>
    </>
  );
}
