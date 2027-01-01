"use client";

/**
 * 9.13: several at once. Each is still published (or sent) on its own, for exactly what is shown here and with every check one
 * alone gets; one that can't go says why and leaves the others as they finished. What a Manager sent and the Owner's own finished
 * drafts are in the same list, because to the Owner they are the same question.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Answer, FOCUS } from "@/components/app/agreements/look";
import { Agent, HAIR, NEED } from "@/components/app/buildings/look";
import { Box, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { HoldButton } from "@/components/app/hold-button";
import { OpenButton } from "@/components/app/open-button";
import { ChevronDown, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useRecentSignIn } from "@/lib/app/recent-sign-in";
import { messageOf } from "@/lib/app/request-error";
import { changeSays, checked, concernOf, firstName, nameOf, readyDraft, unfinished, type Row } from "@/lib/app/service-words";
import { changePath, partPath, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { FIG, KindTile, TellSelestial, Tick, Words } from "./look";
import { ChangeLine, Checks, Jobs } from "./windows";

type Outcome = { ok: boolean; words: string };
const NONE = { required: false, note: "" };
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function ReviewAll() {
  const { companyId } = useCompany();
  const catalog = useQuery(api.services.catalog, { companyId });
  const publish = useMutation(api.services.publishDraft);
  const submit = useMutation(api.services.submit);
  const approve = useMutation(api.services.approve);
  const confirming = useRecentSignIn();
  const [picks, setPicks] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  if (!catalog)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening">
        <Skeleton className="h-10 w-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  const back = { href: SERVICES_ROOT, label: "Services" };
  if (!catalog.canDraft)
    return (
      <div className="grid gap-4">
        <Answer back={back} title="This isn’t yours to do." />
        <Small>Owners and Managers check services.</Small>
      </div>
    );
  const sent = (row: Row) => catalog.canPublish && row.waiting !== null && row.waiting.state === "in_review" && !row.waiting.moved;
  const ready = catalog.services.filter((row) => !outcomes[row.id] && (sent(row) || readyDraft(row)));
  const left = catalog.services.filter((row) => unfinished(row) && !row.waiting);
  const elsewhere = catalog.services.filter((row) => row.waiting && !ready.includes(row) && !outcomes[row.id]);
  const done = catalog.services.filter((row) => outcomes[row.id]);
  // What an agent isn't sure about starts unticked: it takes a look first.
  const on = (row: Row) => picks[row.id] ?? !(row.waiting && concernOf(row.waiting.checks));
  const picked = ready.filter(on);
  const asks = picked.some((row) => !sent(row));
  const owner = catalog.owner ?? "the Owner";
  const go = async () => {
    setBusy(true);
    for (const row of picked) {
      const say = (ok: boolean, words: string) => setOutcomes((all) => ({ ...all, [row.id]: { ok, words } }));
      try {
        await confirming(async () => {
          if (sent(row)) {
            const { state } = await approve({ companyId, changeId: row.waiting!.id, hash: row.waiting!.hash, publish: true });
            say(true, state === "scheduled" ? "It has a date" : row.waiting!.kind === "archive" ? "Stopped" : "Live now");
          } else if (catalog.canPublish) {
            const { state } = await publish({ companyId, serviceId: row.id, expectedRevision: row.draft!.revision, reason: reason.trim() });
            say(true, state === "nothing" ? "It was live already" : state === "scheduled" ? "It has a date" : "Live now");
          } else {
            await submit({ companyId, serviceId: row.id, expectedRevision: row.draft!.revision, reason: reason.trim(), customerNotice: NONE, contractReview: NONE });
            say(true, `${owner.charAt(0).toUpperCase()}${owner.slice(1)} has it`);
          }
        });
      } catch (caught) {
        say(false, messageOf(caught));
      }
    }
    setBusy(false);
  };
  const title = ready.length ? `${ready.length} ${ready.length === 1 ? "is" : "are"} ready to ${catalog.canPublish ? "publish" : "send"}.` : done.length ? (done.every((row) => outcomes[row.id]!.ok) ? "All done." : "Some couldn’t go.") : left.length ? "Nothing is ready yet." : "Nothing to publish.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={back} title={title} />
      {done.length ? (
        <Box label="What happened">
          <ul aria-live="polite">
            {done.map((row) => {
              const outcome = outcomes[row.id]!;
              return (
                <li key={row.id} className={cn("flex min-h-14 items-center gap-3 py-2", HAIR)}>
                  {outcome.ok ? (
                    <Tick />
                  ) : (
                    <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-destructive text-white">
                      <X className="size-3.5" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 leading-tight">
                    <Link href={servicePath(row.id)} className={cn("rounded font-semibold tracking-[-0.02em] text-strong hover:underline", FOCUS)}>
                      {nameOf(row)}
                    </Link>
                    <span className={cn("block text-sm", outcome.ok ? "text-muted-foreground" : "text-destructive-foreground")}>{outcome.words}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Box>
      ) : null}
      {ready.length || left.length ? (
        <Box label="Services">
          <ul>
            {ready.map((row) => (
              <Pick key={row.id} row={row} on={on(row)} disabled={busy} onChange={(next) => setPicks((now) => ({ ...now, [row.id]: next }))} />
            ))}
            {left.map((row) => (
              <li key={row.id} className={cn("flex min-h-16 items-center gap-3 py-2", HAIR)}>
                <Tick on={false} />
                <KindTile kind={row.category} className="hidden @2xl/main:grid" />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block font-semibold tracking-[-0.02em] text-strong">{nameOf(row)}</span>
                  <span className={cn("block text-sm", NEED)}>
                    {row.draft!.priced ? row.draft!.firstBlocker : "Set its price first"}
                    {row.draft!.blockers > 1 ? `. ${row.draft!.blockers - 1} more` : ""}
                  </span>
                </span>
                <Link href={partPath(row.id, "finish")} className={buttonClasses({ variant: "outline" })}>
                  Finish it<span className="sr-only">: {nameOf(row)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
      {ready.length ? (
        <Box trace label={catalog.canPublish ? "Publish them" : "Send them"} className="grid gap-4">
          {asks ? <Words label="Why?" value={reason} placeholder="Pay went up in January" onChange={setReason} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Small className="min-w-0 flex-1 basis-52">{asks && !reason.trim() && picked.length ? "Say why, and it can go." : catalog.canPublish ? "Booked visits keep their price." : `${owner.charAt(0).toUpperCase()}${owner.slice(1)} checks each one.`}</Small>
            {catalog.canPublish ? (
              <HoldButton label={picked.length === 1 ? "Hold to publish" : `Hold to publish ${picked.length}`} holdingLabel="Keep holding" busy={busy} disabled={!picked.length || (asks && !reason.trim())} className="w-full @2xl/main:w-64" onConfirm={() => void go()} />
            ) : (
              <Button variant="primary" size="lg" loading={busy} disabled={!picked.length || !reason.trim()} onClick={() => void go()}>
                Send {picked.length} to {owner}
              </Button>
            )}
          </div>
        </Box>
      ) : null}
      {elsewhere.length ? (
        <Box label="Already sent">
          <H2>Already sent</H2>
          <ul className="mt-1">
            {elsewhere.map((row) => (
              <li key={row.id} className={HAIR}>
                <Link href={changePath(row.waiting!.id)} className={cn("flex min-h-14 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{nameOf(row)}</span>
                    <span className="block text-sm text-muted-foreground">{row.waiting!.state === "scheduled" ? `Starts ${row.waiting!.effectiveAt ? shortDay(row.waiting!.effectiveAt) : "on its date"}` : row.waiting!.moved ? "It changed since it was sent" : `Waits for ${catalog.canPublish ? "your" : `${owner}’s`} yes`}</span>
                  </span>
                  <span className="text-sm font-medium text-brand-700 dark:text-brand-300">Open it</span>
                </Link>
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
      <TellSelestial chips={["What’s different?", "Which one first?"]} />
    </div>
  );
}

/** One of them: tick it, and open it to see what changes and who checked it. */
function Pick({ row, on, disabled, onChange }: { row: Row; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const { waiting } = row;
  const checks = waiting ? checked(waiting.checks) : [];
  const concern = waiting ? concernOf(waiting.checks) : null;
  const amount = waiting ? (waiting.kind === "publish" ? waiting.now?.amount : null) : row.price?.amount;
  const was = waiting?.kind === "publish" ? waiting.was?.amount : null;
  const by = waiting ? (waiting.mine ? "You sent it" : `${waiting.by.startsWith("Selestial") ? "Selestial" : firstName(waiting.by)} sent it`) : row.live ? "Changes to a live one" : row.prepared ? "Selestial wrote it" : "New";
  return (
    <li className={cn("grid gap-3 py-2", HAIR)}>
      <div className="flex min-h-12 items-center gap-3">
        <Checkbox checked={on} disabled={disabled} onCheckedChange={onChange} aria-label={`Include ${nameOf(row)}`} />
        <OpenButton aria-expanded={open} onClick={() => setOpen((now) => !now)} className={cn("flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left leading-tight", FOCUS)}>
          <KindTile kind={row.category} className="hidden @2xl/main:grid" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold tracking-[-0.02em] text-strong">{nameOf(row)}</span>
            <span className={cn("flex items-center gap-1.5 text-sm", concern ? NEED : "text-muted-foreground")}>
              {checks.length ? (
                <span aria-hidden className="flex shrink-0">
                  {checks.map((check, i) => (
                    <Agent key={check.agent} agent={check.agent} className={cn("size-4.5", i > 0 && "-ml-1")} />
                  ))}
                </span>
              ) : null}
              {concern ? `${concern.agent === "recruiter" ? "Recruiter" : "Dispatch"} isn’t sure` : by}
            </span>
          </span>
          <span className={cn("shrink-0 text-right font-semibold tracking-[-0.03em] tabular-nums", FIG)}>{amount ? (was && was !== amount ? `${was} to ${amount}` : amount) : waiting ? changeSays(waiting) : null}</span>
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-brand-300 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </OpenButton>
      </div>
      {open ? waiting ? <Sent waiting={waiting} /> : <Mine serviceId={row.id} /> : null}
    </li>
  );
}

const shell = "grid gap-4 rounded-2xl bg-brand-500/[.05] p-4 dark:bg-brand-500/12";
function Sent({ waiting }: { waiting: NonNullable<Row["waiting"]> }) {
  return (
    <div className={shell}>
      <Jobs prices={waiting.prices} />
      <ul>{waiting.changes.slice(0, 8).map((line) => <ChangeLine key={line} line={line} />)}</ul>
      <Small>“{waiting.reason}”</Small>
      <Checks checks={waiting.checks} />
      <Link href={changePath(waiting.id)} className="w-fit text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
        See all of it
      </Link>
    </div>
  );
}

/** What the service's own check shows, read from the saved draft. */
function Mine({ serviceId }: { serviceId: Id<"services"> }) {
  const { companyId } = useCompany();
  const review = useQuery(api.services.reviewPreview, { companyId, serviceId });
  if (!review?.draft) return <Skeleton className="h-28 rounded-2xl" />;
  const { draft } = review;
  return (
    <div className={shell}>
      <Jobs prices={draft.prices} />
      <ul>{draft.changes.slice(0, 8).map((line) => <ChangeLine key={line} line={line} />)}</ul>
      <Checks checks={draft.checks} />
      <Small>{draft.impact.join(" ")}</Small>
      <Link href={servicePath(serviceId)} className="w-fit text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
        Open it
      </Link>
    </div>
  );
}
