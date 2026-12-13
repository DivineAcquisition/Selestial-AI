"use client";

/** Every objective the person may see, by shelf: open (exceptions first), drafts, completed and archived. */
import { useQuery } from "convex/react";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ObjectiveRowLink } from "./today";

const SHELVES = [
  { id: "open", label: "Open" },
  { id: "drafts", label: "Drafts" },
  { id: "completed", label: "Completed" },
  { id: "archived", label: "Archived" },
] as const;
type Shelf = (typeof SHELVES)[number]["id"];

const EMPTY: Record<Shelf, string> = {
  open: "No objectives are running.",
  drafts: "No plans are waiting for review.",
  completed: "Nothing has finished yet.",
  archived: "Nothing is archived.",
};

export function ObjectivesScreen() {
  const { companyId } = useCompany();
  const [shelf, setShelf] = useState<Shelf>("open");
  const rows = useQuery(api.objectives.list, { companyId, shelf });
  const now = useNow();
  const chat = useChat();
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Objectives"
        lead="What you asked your team to accomplish, how close it is, and where you're needed."
        actions={
          <Button variant="default" onClick={() => chat.ask("")}>
            New objective
          </Button>
        }
      />
      <div role="tablist" aria-label="Objectives by state" className="flex flex-wrap gap-1 border-b border-border">
        {SHELVES.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={shelf === item.id}
            onClick={() => setShelf(item.id)}
            className={cn("-mb-px min-h-10 border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", shelf === item.id ? "border-[#6838ef] text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={SHELVES.find((s) => s.id === shelf)?.label}>
        {rows === undefined ? (
          <div className="grid gap-2">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title={EMPTY[shelf]} detail={shelf === "open" ? "Tell Selestial what you want accomplished from Today or the chat. It proposes a plan from your records first." : ""} />
        ) : (
          <ul className="grid gap-2 @3xl/main:grid-cols-2">
            {rows.map((row) => (
              <li key={row.id}>
                <ObjectiveRowLink row={row} now={now} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
