"use client";

/**
 * Market prices: what comparable companies publish, on one line with your own price, where each was found, and what isn't clear. A
 * question is asked in Chat's own box; a search is started there, with the person's yes to its credits. Nothing here changes a price.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Answer, FOCUS } from "@/components/app/agreements/look";
import { HAIR } from "@/components/app/buildings/look";
import { Box, H2, Pills, Small } from "@/components/app/clients/look";
import { useChat } from "@/components/app/chat/chat-context";
import { Composer, type Outgoing } from "@/components/app/chat/composer";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ChatIcon, ExternalLink, FilesIcon, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { chatLink } from "@/lib/app/chat/links";
import { InputNotice } from "@/lib/app/request-error";
import { briefPath, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shortCents } from "../../../../convex/lib/services/card";
import { startingCents } from "../../../../convex/lib/services/engine";
import { comparableRange } from "../../../../convex/lib/services/research";
import { FIG, Fold, Money, MoneyRow, SelLine, SwitchLine, Tag, TellSelestial, Win, Words } from "./look";

const HOME = { href: SERVICES_ROOT, label: "Services" };
const LIST = { href: `${SERVICES_ROOT}/research`, label: "Market prices" };
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const STATE: Record<string, string> = { queued: "About to look", running: "Looking", ready: "Done", failed: "Didn’t finish", blocked: "Couldn’t look" };

/** Ideas to start from, using the company's own area when it is known. Picking one fills the box; the person still sends it. */
function ideas(area: string): string[] {
  const near = area && area.length <= 40 ? ` near ${area}` : " near me";
  return [`What do others charge for a standard clean${near}?`, "How do others price deep cleans?", `Do people want rental turnovers${near}?`, "What do others charge for small offices?"];
}

export function ResearchHome() {
  const { companyId } = useCompany();
  const data = useQuery(api.servicesResearch.briefs, { companyId });
  const profile = useQuery(api.services.profile, { companyId });
  const chats = useQuery(api.chat.researchChats, { companyId });
  const send = useMutation(api.chat.send);
  const router = useRouter();
  const { page } = useChat();
  const [seed, setSeed] = useState("");
  const [model, setModel] = useState<string | null>(null);
  if (!data)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening market prices">
        <Skeleton className="h-10 w-72 rounded-2xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  const start = async (outgoing: Outgoing) => {
    const result = await send({
      companyId,
      text: outgoing.text,
      clientKey: outgoing.clientKey,
      page: outgoing.includePage && page ? page.path : undefined,
      context: outgoing.records.map((record) => ({ table: record.table, id: record.id })),
      attachments: outgoing.files.map((file) => ({ storageId: file.storageId as Id<"_storage">, name: file.name })),
      model: model ?? undefined,
      origin: { kind: "research" },
    });
    router.push(chatLink({ kind: "general", id: result.conversationId }));
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={HOME} title="What do others charge?" />
      {data.canStart ? (
        <Box trace label="Ask Selestial" className="grid gap-4 @2xl/main:p-7">
          <SelLine as="h2" title="Ask, and it looks for you" />
          <div className="flex flex-wrap gap-2">
            {ideas(profile?.context.serviceAreas.trim() ?? "").map((idea) => (
              <button key={idea} type="button" onClick={() => setSeed(idea)} className={cn("min-h-9 cursor-pointer rounded-full bg-brand-500/[.08] px-3.5 py-1.5 text-left text-sm font-medium text-strong pointer-coarse:min-h-11 dark:bg-brand-500/25", FOCUS)}>
                {idea}
              </button>
            ))}
          </div>
          <Composer working={false} stopping={false} seed={seed} placeholder="Ask about prices near you" onSend={start} onStop={async () => undefined} model={model} onModel={async (key) => setModel(key)} />
          <Small>It answers in Chat. Looking on the web uses 10 credits, and it asks first. It never changes your price.</Small>
        </Box>
      ) : null}
      <Box label="What it looked up">
        <H2>What it looked up</H2>
        {data.briefs.length ? (
          <ul className="mt-1">
            {data.briefs.map((brief) => (
              <li key={brief.id} className={HAIR}>
                <Link href={briefPath(brief.id)} className={cn("flex min-h-15 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{brief.question}</span>
                    <span className="block text-sm text-muted-foreground">
                      {brief.geography || "No area given"}. {shortDay(brief.createdAt)}
                      {brief.origin === "setup" ? ", from your setup" : ""}
                    </span>
                  </span>
                  <Tag on={brief.state !== "ready"}>{brief.state === "ready" ? `${brief.findings} found` : (STATE[brief.state] ?? brief.state)}</Tag>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Small className="mt-1">Nothing yet.</Small>
        )}
      </Box>
      {chats?.length ? (
        <Fold icon={ChatIcon} title="Your chats about prices" detail={`${chats.length}`}>
          <ul>
            {chats.map((chat) => (
              <li key={chat.id} className={HAIR}>
                <Link href={chatLink({ kind: "general", id: chat.id })} className={cn("flex min-h-13 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <span className="min-w-0 flex-1 truncate font-semibold tracking-[-0.02em] text-strong">{chat.title}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">{chat.state === "working" ? "Answering" : shortDay(chat.updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
    </div>
  );
}

// ── 9.15 ─────────────────────────────────────────────────────────────────────────────────────────

type Brief = NonNullable<ReturnType<typeof useQuery<typeof api.servicesResearch.brief>>>;
type Point = { key: string; name: string; cents: number };

/** The prices that can be compared, from the findings behind the brief's own range: one kind of price, for one kind of job. */
function comparable(brief: Brief): { points: Point[]; unit: string; kind: string; sameKind: boolean } | null {
  const range = comparableRange(brief.findings);
  if (!range) return null;
  const points = brief.findings
    .filter((f) => f.comparable && f.priceCents !== null && f.unit.toLowerCase() === range.unit.toLowerCase() && f.basis !== "ai_inference" && f.basis !== "company_data")
    .map((f) => ({ key: f.id, name: brief.sources.find((s) => f.sources.includes(s.number))?.title ?? f.geography, cents: f.priceCents! }))
    .sort((a, b) => a.cents - b.cents);
  const kind = range.basis === "advertised_starting" ? "Prices they start from" : range.basis === "estimated" ? "Prices they publish as a guess" : "Prices they publish";
  // Your own price is only set beside prices of the same kind: what they start from, for one visit, against what yours starts from.
  return { points, unit: range.unit, kind, sameKind: range.basis === "advertised_starting" && /visit|clean|job|turnover/.test(range.unit.toLowerCase()) };
}

export function BriefView({ briefId }: { briefId: string }) {
  const { companyId } = useCompany();
  const brief = useQuery(api.servicesResearch.brief, { companyId, briefId: briefId as Id<"researchBriefs"> });
  const catalog = useQuery(api.services.catalog, { companyId });
  const attach = useMutation(api.servicesResearch.attachToDraft);
  const router = useRouter();
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState(false);
  // Which service it is about: the one it was started from, the one picked here, or the only one its question names.
  const named = catalog?.services.filter((row) => row.live && brief?.question.toLowerCase().includes(row.name.toLowerCase())) ?? [];
  const serviceId = picked || brief?.serviceId || (named.length === 1 ? named[0]!.id : "");
  const view = useQuery(api.services.service, serviceId ? { companyId, serviceId: serviceId as Id<"services"> } : "skip");
  if (!brief)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening">
        <Skeleton className="h-10 w-72 rounded-2xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  const found = comparable(brief);
  const spec = view?.live?.spec ?? null;
  const own = spec && found?.sameKind ? startingCents(spec) : null;
  const more = own !== null && found ? found.points.filter((point) => point.cents > own).length : 0;
  const total = found?.points.length ?? 0;
  const looking = brief.state === "queued" || brief.state === "running";
  const title = looking ? "Selestial is looking." : own !== null && total ? (more === total ? "Everyone charges more than you." : more === 0 ? "You charge the most." : `${more} of ${total} charge more than you.`) : total ? `It found ${total} ${total === 1 ? "price" : "prices"}.` : brief.state === "ready" ? "Nothing to compare yet." : "It couldn’t look.";
  const use = (findingId?: string) =>
    void run(async () => {
      if (!serviceId) throw new InputNotice("Pick the service first.");
      await attach({ companyId, briefId: brief.id, serviceId: serviceId as Id<"services">, ...(findingId ? { findingId } : {}) });
      router.push(servicePath(serviceId));
    });
  const unclear = brief.summary?.uncertain ?? [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        back={LIST}
        title={title}
        actions={
          brief.conversationId ? (
            <Link href={chatLink({ kind: "general", id: brief.conversationId })} className={buttonClasses({ variant: "outline" })}>
              <ChatIcon aria-hidden /> Open the chat
            </Link>
          ) : null
        }
      />
      <Box trace label="Prices, side by side" className="grid gap-6 @2xl/main:p-7">
        <SelLine title={brief.question} state={looking ? "Looking" : `Looked ${shortDay(brief.finishedAt ?? brief.createdAt)}`} tone="wait" />
        {looking ? <Small>You can leave this page. It shows here when it’s done.</Small> : null}
        {brief.blocked ? <p className="text-strong">{brief.blocked}</p> : null}
        {found && total ? (
          <>
            <PriceLine points={found.points} own={own} />
            <Small>
              {found.kind}, {found.unit}
              {own !== null && spec ? `. Yours is where ${spec.name.toLowerCase()} starts` : ""}. Not what people really paid.
            </Small>
          </>
        ) : null}
      </Box>
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Box label="Where it looked" className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <H2>Where it looked</H2>
            {brief.canEdit ? (
              <Button variant="outline" onClick={() => setAdding(true)}>
                <Plus aria-hidden /> Add a price you know
              </Button>
            ) : null}
          </div>
          {brief.sources.length ? (
            <ul>
              {brief.sources.map((source) => (
                <li key={source.id} id={`source-${source.number}`} className={cn("flex min-h-15 scroll-mt-20 items-center gap-3 py-2 leading-tight", HAIR)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">
                      {source.title}
                      {source.url ? (
                        <a href={source.url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${source.title}’s page`} className={cn("ml-1 inline-grid size-7 place-items-center rounded-full align-middle text-brand-300 hover:bg-brand-500/[.08]", FOCUS)}>
                          <ExternalLink aria-hidden className="size-3.5" />
                        </a>
                      ) : null}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {source.origin === "web" ? "Their website" : source.origin === "owner" ? "Your team added it" : "Your own records"}, {shortDay(source.retrievedAt)}
                      {source.excerpt ? `. “${source.excerpt}”` : ""}
                    </span>
                  </span>
                  {source.priceCents !== null ? (
                    <span className="text-right">
                      <Money>{shortCents(source.priceCents)}</Money>
                      <span className="block text-sm text-muted-foreground">{source.priceKind === "advertised_starting" ? "and up" : source.unit}</span>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <Small>{looking ? "It is still looking." : "Nowhere yet."}</Small>
          )}
        </Box>
        <div className="grid gap-3">
          {unclear.length ? (
            <Box label="What isn’t clear" className="grid gap-2">
              <H2>What isn’t clear</H2>
              {unclear.map((line) => (
                <p key={line} className="text-[0.95rem] leading-snug text-strong">
                  {line}
                </p>
              ))}
            </Box>
          ) : null}
          {brief.summary?.options.length ? (
            <Box label="What you could do" className="grid gap-3">
              <H2>What you could do</H2>
              {brief.summary.options.map((option) => (
                <div key={option.label} className="leading-snug">
                  <p className="font-semibold tracking-[-0.02em] text-strong">{option.label}</p>
                  <Small>{option.tradeoff}</Small>
                </div>
              ))}
            </Box>
          ) : null}
          {brief.canEdit && !looking ? (
            <Box label="Keep it with a service" className="grid gap-3">
              <H2>Keep it with a service</H2>
              <Select value={serviceId} onValueChange={(next) => setPicked(next ?? "")} aria-label="Which service" options={(catalog?.services ?? []).filter((row) => row.status !== "archived").map((row) => ({ value: row.id, label: row.name }))} emptyLabel="Pick a service" placeholder="Pick a service" searchable="auto" />
              <Button variant="outline" className="justify-self-start" loading={busy} disabled={!serviceId} onClick={() => use()}>
                Keep it there
              </Button>
              <Small>It shows beside the next change to it. No price changes.</Small>
              <FormError message={error} />
            </Box>
          ) : null}
        </div>
      </div>
      {brief.findings.length ? (
        <Fold icon={FilesIcon} title="Everything it found" detail={`${brief.findings.length}, each with where it’s from`}>
          <ul>
            {brief.findings.map((f) => (
              <li key={f.id} className={cn("grid gap-1 py-3", HAIR)}>
                <p className="leading-snug text-strong">{f.statement}</p>
                <Small>
                  <span title={f.basisMeaning}>{f.basisLabel}</span>
                  {f.sources.length ? <>. From {f.sources.map((n, i) => <a key={n} href={`#source-${n}`} className="font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">{i ? ", " : ""}{brief.sources.find((s) => s.number === n)?.title ?? n}</a>)}</> : null}. {f.limitation}
                </Small>
                {brief.canEdit && serviceId && f.id !== "range" ? (
                  <Button variant="ghost" className="justify-self-start" disabled={busy} onClick={() => use(f.id)}>
                    Keep this one with it
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
      <TellSelestial chips={["Look again", "Compare deep cleans"]} />
      <AddPrice key={String(adding)} open={adding} briefId={brief.id} area={brief.geography} onClose={() => setAdding(false)} />
    </div>
  );
}

/** Each price as a dot on one line, and yours above it. The list under it says the same, so nothing is only in the drawing. */
function PriceLine({ points, own }: { points: readonly Point[]; own: number | null }) {
  const all = [...points.map((point) => point.cents), ...(own !== null ? [own] : [])];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const pad = Math.max((high - low) * 0.18, high * 0.03, 100);
  const at = (cents: number) => ((cents - low + pad) / (high - low + pad * 2)) * 100;
  // A price that would sit on the last one's words is still a dot; the list below names it.
  const said = points.reduce<number[]>((kept, point) => (at(point.cents) - (kept.at(-1) ?? -100) > 13 ? [...kept, at(point.cents)] : kept), []);
  const says = `${own !== null ? `You start at ${shortCents(own)}. ` : ""}${points.map((point) => `${point.name} ${shortCents(point.cents)}`).join(", ")}`;
  return (
    <div role="img" aria-label={says} className="relative mx-1 h-24">
      <span className="absolute top-12 right-0 left-0 h-2 rounded-full bg-brand-500/[.13] dark:bg-brand-500/30" />
      {points.map((point) => {
        const x = at(point.cents);
        return (
          <span key={point.key} className="absolute top-12 -translate-x-1/2" style={{ left: `${x}%` }}>
            <span className="mx-auto -mt-1 block size-4 rounded-full bg-[#a48bff] ring-4 ring-white dark:ring-[#1d1a2a]" />
            {said.includes(x) ? <span className="mt-1.5 block text-sm font-medium whitespace-nowrap text-strong tabular-nums">{shortCents(point.cents)}</span> : null}
          </span>
        );
      })}
      {own !== null ? (
        <span className="absolute top-0 -translate-x-1/2" style={{ left: `${at(own)}%` }}>
          <span className="block rounded-full bg-brand-500 px-3.5 py-1 text-sm font-semibold whitespace-nowrap text-white">You, {shortCents(own)}</span>
          <span className="mx-auto block h-3.5 w-0.5 bg-brand-500" />
          <span className={cn("mx-auto -mt-px block size-5 rounded-full bg-brand-500 ring-4 ring-white dark:ring-[#1d1a2a]", FIG)} />
        </span>
      ) : null}
    </div>
  );
}

// ── 9.30 ─────────────────────────────────────────────────────────────────────────────────────────

type Kind = "advertised_starting" | "estimated" | "firm_published";

function AddPrice({ open, briefId, area, onClose }: { open: boolean; briefId: Id<"researchBriefs">; area: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const add = useMutation(api.servicesResearch.addSource);
  const { busy, error, run } = useRun();
  const [title, setTitle] = useState("");
  const [cents, setCents] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>("firm_published");
  const [unit, setUnit] = useState("per visit");
  const [url, setUrl] = useState("");
  const [where, setWhere] = useState(area);
  const [excerpt, setExcerpt] = useState("");
  const [same, setSame] = useState(true);
  const save = () =>
    void run(async () => {
      await add({ companyId, briefId, source: { ...(url.trim() ? { url: url.trim() } : {}), title: title.trim(), geography: where, excerpt, priceCents: cents, priceKind: cents === null ? null : kind, unit, comparable: same, limitation: "" } });
      onClose();
    });
  return (
    <Win
      open={open}
      onClose={onClose}
      title="Add a price you know"
      foot={
        <div className="grid w-full gap-2">
          <FormError message={error} />
          <Button variant="primary" size="lg" loading={busy} disabled={!title.trim()} onClick={save}>
            Add it
          </Button>
        </div>
      }
    >
      <Words label="Who charges it?" value={title} max={200} placeholder="Bright Home" onChange={setTitle} />
      <ul>
        <MoneyRow label="How much?" none="0" cents={cents} onCents={setCents} />
      </ul>
      <Pills label="What kind of price" items={[{ id: "firm_published", label: "Set price" }, { id: "advertised_starting", label: "From" }, { id: "estimated", label: "A guess" }]} at={kind} onPick={setKind} />
      <Words label="For what?" value={unit} max={60} placeholder="per visit" onChange={setUnit} />
      <Words label="Where did you see it?" type="url" value={url} max={500} placeholder="https://" onChange={setUrl} />
      <Words label="Which area?" value={where} max={200} onChange={setWhere} />
      <Words label="What does it include?" value={excerpt} max={300} placeholder="2 bed, 1 bath, no oven" onChange={setExcerpt} />
      <ul>
        <SwitchLine label="It’s the same kind of clean as yours" on={same} onChange={setSame} />
      </ul>
      <Small>It never changes your own price.</Small>
    </Win>
  );
}

