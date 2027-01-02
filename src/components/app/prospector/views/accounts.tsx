"use client";

/**
 * Accounts in the five views (docs/prospector/08-five-views.md): every business the team saved, uploaded or is working on, as one list with its
 * record beside it. Calls and visits are cuts of the same businesses and keep their own pages (calls.tsx, visits.tsx).
 */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ListSearch, useListSearch } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { VIEW_TRAY, viewPill } from "@/components/app/glass";
import { RecordBeside } from "@/components/app/records/beside";
import { useInSight } from "@/components/app/records/in-sight";
import { ReturnBanner } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { useDebounced } from "@/lib/app/use-debounced";

import { api } from "../../../../../convex/_generated/api";
import { CallList, CallOne } from "../calls";
import { ACCOUNTS_PATH, PROSPECTOR_PATH, StageBadge } from "../shared";
import { VisitList, VisitOne } from "../visits";
import { OpenRecord } from "./business";
import { ImportDialog } from "./discover";
import { OPPORTUNITIES_PATH, ViewsFrame } from "./frame";
import { Evidence, LIST, ListRow, Nothing, RowsWaiting, useManages } from "./parts";

type Answer = Extract<FunctionReturnType<typeof api.prospectorDiscover.accounts>, { started: true }>;
/** How many are listed before someone asks for more, and how many more each time. */
const PAGE = 60;
/** What the address says (`?view=`), and the cut it reads. The old addresses keep their names. */
const CUTS = [
  { id: "all", label: "All", read: "all" },
  { id: "ready", label: "Ready", read: "ready" },
  { id: "needs_contact", label: "Needs contact", read: "needs_contact" },
  { id: "call", label: "Call", read: null },
  { id: "visit", label: "Visit", read: null },
  { id: "working", label: "Working", read: "working" },
  { id: "sales", label: "With Sales", read: "sales" },
  { id: "set_aside", label: "Set aside", read: "aside" },
] as const;
type Cut = (typeof CUTS)[number]["id"];

const EMPTY: Record<Cut, { title: string; words: string }> = {
  all: { title: "No accounts yet", words: "Save a business in Discover, or import your own list. Both are free." },
  ready: { title: "Nobody ready to write to", words: "A business is ready once there is a verified address for someone there." },
  needs_contact: { title: "Nobody waiting for a contact", words: "Businesses you save wait here until you find who buys cleaning, call them or stop by." },
  call: { title: "", words: "" },
  visit: { title: "", words: "" },
  working: { title: "Nothing under way", words: "Businesses being looked up or written to show here." },
  sales: { title: "None with Sales yet", words: "A business goes to Sales when someone there asks for a walkthrough or a price." },
  set_aside: { title: "None set aside", words: "What you set aside, what didn’t fit, and who asked not to be contacted." },
};

export function AccountsView() {
  const params = useSearchParams();
  const router = useRouter();
  const asked = params.get("view");
  const account = params.get("account") ?? params.get("open");
  // Spotted moved to Opportunities. Everything else the link named goes with it.
  const moved = asked === "spotted";
  useEffect(() => {
    if (!moved) return;
    const rest = new URLSearchParams(window.location.search);
    rest.delete("view");
    router.replace(`${OPPORTUNITIES_PATH}${rest.size ? `?${rest}` : ""}`);
  }, [moved, router]);
  if (moved) return <RowsWaiting label="Opening Opportunities" />;
  // One call or one door is a page of its own, as it was.
  if (account && asked === "call") return <CallOne id={account} />;
  if (account && asked === "visit") return <VisitOne id={account} />;
  const cut: Cut = CUTS.find((row) => row.id === asked)?.id ?? "all";
  return (
    <ViewsFrame view="accounts">
      <ReturnBanner />
      <Accounts cut={cut} />
    </ViewsFrame>
  );
}

function Accounts({ cut }: { cut: Cut }) {
  const { companyId } = useCompany();
  const manages = useManages();
  const [search, setSearch] = useListSearch();
  const term = useDebounced(search.trim(), 250);
  const { openId, open, close } = useOpenRecord({ legacy: "account" });
  const [importing, setImporting] = useState(false);
  const read = CUTS.find((row) => row.id === cut)!.read;
  const [asked, setAsked] = useState({ of: "", limit: PAGE });
  const of = `${cut}:${term}`;
  const limit = asked.of === of ? asked.limit : PAGE;
  const answer = useStableQuery(api.prospectorDiscover.accounts, { companyId, view: read ?? "all", limit, ...(term ? { search: term } : {}) });
  const today = useStableQuery(api.prospectorTouches.today, { companyId });
  const started = answer?.started ? answer : null;
  const count = (id: Cut): string | undefined => {
    if (id === "call") return today?.started ? today.call.count.toLocaleString() : undefined;
    if (id === "visit") return today?.started ? today.visit.count.toLocaleString() : undefined;
    const of = started?.counts[CUTS.find((row) => row.id === id)!.read as keyof Answer["counts"]];
    return of ? `${of.n.toLocaleString()}${of.over ? "+" : ""}` : undefined;
  };
  const strip = useInSight<HTMLElement>(cut);
  const list = (
    <div className="@container/list grid min-w-0 gap-3">
      {read ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ListSearch label="Search accounts" placeholder="Name, website or city" value={search} onChange={setSearch} className="sm:max-w-none" />
          {manages ? (
            <Button variant="outline" className="min-h-11 sm:min-h-10" onClick={() => setImporting(true)}>
              <Upload aria-hidden /> Import a list
            </Button>
          ) : null}
        </div>
      ) : null}
      <nav ref={strip} aria-label="Which accounts" className={VIEW_TRAY}>
        {CUTS.map(({ id, label }) => {
          const n = count(id);
          return (
            <Link key={id} href={id === "all" ? ACCOUNTS_PATH : `${ACCOUNTS_PATH}?view=${id}`} aria-current={id === cut ? "page" : undefined} className={viewPill(id === cut)}>
              {label}
              {n !== undefined ? <span className="ml-1.5 text-xs font-normal tabular-nums">{n}</span> : null}
            </Link>
          );
        })}
      </nav>
      {cut === "call" ? (
        <CallList />
      ) : cut === "visit" ? (
        <VisitList />
      ) : answer === undefined ? (
        <RowsWaiting label="Loading accounts" />
      ) : !started?.rows.length ? (
        term ? (
          <Nothing title="Nothing matches" words="No account has that name, website or city in this list.">
            <Button variant="primary" className="min-h-11" onClick={() => setSearch("")}>
              Clear the search
            </Button>
          </Nothing>
        ) : (
          <Nothing {...EMPTY[cut]}>
            <Button variant="primary" className="min-h-11" render={<Link href={PROSPECTOR_PATH} />}>
              Look in Discover
            </Button>
            {cut !== "all" && started?.counts.all.n ? (
              <Button variant="outline" className="min-h-11" render={<Link href={ACCOUNTS_PATH} />}>
                See every account
              </Button>
            ) : null}
          </Nothing>
        )
      ) : (
        <Rows rows={started.rows} more={started.more} cut={started.cut} onMore={() => setAsked({ of, limit: limit + PAGE })} openId={openId} onOpen={open} />
      )}
    </div>
  );
  return (
    <>
      {read ? <RecordBeside openId={openId} label="Account" back="Accounts" onClose={close} record={openId ? <OpenRecord id={openId} onMoved={open} /> : null} list={list} /> : list}
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </>
  );
}

function Rows({ rows, more, cut, onMore, openId, onOpen }: { rows: Answer["rows"]; more: boolean; cut: boolean; onMore: () => void; openId: string | null; onOpen: (id: string) => void }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <>
      <p role="status" className="sr-only">
        {rows.length} shown
      </p>
      <ul aria-label="Accounts" className={LIST}>
        {rows.map((row) => (
          <ListRow
            key={row.id}
            id={row.id}
            open={row.id === openId}
            segment={row.kind}
            title={row.name}
            detail={row.nextAction ?? ([row.contact?.name, row.target].filter(Boolean).join(", ") || (row.stage === "new" ? "Find who buys cleaning." : undefined))}
            place={[row.place, row.lastContactedAt && now ? `written to ${ago(row.lastContactedAt, now, timezone)}` : null].filter(Boolean).join(" · ")}
            badge={
              <span className="flex flex-wrap items-center gap-1.5">
                <StageBadge stage={row.stage} words={row.stage === "new" ? (row.saved ? "Saved" : "New") : row.stageWords} />
                {row.paused ? <Evidence tone="check">Paused</Evidence> : null}
              </span>
            }
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </ul>
      {more || cut ? (
        <p className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
          <span>{cut ? "The closest matches. Type more of the name to find others." : `${rows.length.toLocaleString()} shown, newest change first.`}</span>
          {more ? (
            <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={onMore}>
              Show more
            </Button>
          ) : null}
        </p>
      ) : null}
    </>
  );
}
