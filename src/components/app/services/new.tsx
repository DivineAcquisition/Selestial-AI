"use client";

/** Adding a service: say it in your own words, bring in the prices you already charge, start from a ready one, or start empty. */
import { listText, SPREADSHEET_ACCEPT } from "@/lib/app/spreadsheet";
import { isXlsx } from "../../../../convex/lib/files/xlsx";
import { InputNotice } from "@/lib/app/request-error";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useRef, useState } from "react";

import { Answer, FOCUS, PRESS } from "@/components/app/agreements/look";
import { Flow, HAIR, pic, Row, type Stop } from "@/components/app/buildings/look";
import { Box, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { ArrowUp, FilesIcon, Plus, TableIcon, TemplateIcon, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { KIND_ORDER, KIND_WORDS } from "@/lib/app/service-words";
import { importPath, partPath, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { blankSpec, CATEGORIES, CATEGORY_LABELS, type Category } from "../../../../convex/lib/services/spec";
import { TEMPLATES, type Template } from "../../../../convex/lib/services/templates";
import { KindTile, Line, Sel, SelLine, Tag, typed, Win, Words } from "./look";

const NEW = `${SERVICES_ROOT}/new`;
const HOME = { href: SERVICES_ROOT, label: "Services" };
const ADD = { href: NEW, label: "Add a service" };

export function NewService() {
  const mode = useSearchParams()?.get("mode");
  const { role } = useCompany();
  if (role === "office")
    return (
      <div className="grid gap-4">
        <Answer back={HOME} title="You can’t add one." />
        <Small>An Owner or Manager adds services.</Small>
      </div>
    );
  return mode === "import" ? <Bring /> : mode === "template" ? <Ready /> : mode === "blank" ? <Blank /> : <Say />;
}

// ── 9.10 ─────────────────────────────────────────────────────────────────────────────────────────

const KINDS: [RegExp, Category][] = [[/airbnb|guest|turnover|vacation|rental|linen/i, "short_term_rental"], [/construction|renovation|builder/i, "post_construction"], [/office|shop|store|retail|warehouse|commercial|gym|clinic|school/i, "commercial"], [/vacant|portfolio|property manager/i, "property_management"], [/window|carpet|floor care|gutter|pressure|event|tile/i, "specialty"]];
/** The kind of cleaning the words sound like. It fills the box in; the person can change it. */
export const kindOf = (text: string): Category => KINDS.find(([words]) => words.test(text))?.[1] ?? "residential";
/** A name out of what was typed: the words before the first price, comma or full stop. */
export function nameFrom(text: string): string {
  const first = (text.split(/[,.;:\n$]|\s[-–—]\s|\s(?:for|at|priced|with)\s|\d/i)[0] ?? "").trim().split(/\s+/).slice(0, 5).join(" ").slice(0, 60);
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
}

/**
 * Say it, and Selestial writes it on the service's own page: the draft is made here, the words go to Selestial beside it, and the
 * page opens with what it is doing. Nothing goes live, and an amount is only ever one the person gave.
 */
function Say() {
  const { companyId } = useCompany();
  const router = useRouter();
  const start = useMutation(api.services.startDraft);
  const send = useMutation(api.chat.send);
  const { busy, error, run, setError } = useRun();
  const [text, setText] = useState("");
  const [named, setNamed] = useState<string | null>(null);
  const [picked, setPicked] = useState<Category | null>(null);
  const name = named ?? nameFrom(text);
  const category = picked ?? kindOf(text);
  const ready = text.trim().length > 0;
  const begin = () => {
    if (!ready) return;
    if (!name.trim()) return setError("Give it a name.");
    void run(async () => {
      const { serviceId, revision } = await start({ companyId, category, spec: { ...blankSpec(category), name: name.trim() }, origin: "manual" });
      await send({ companyId, text: `Draft this service from my description. Ask me for anything a price needs; use only amounts I give.\n\n${text.trim()}`, clientKey: `describe-${serviceId}`, origin: { kind: "service_draft", serviceId }, draftRevision: revision, page: servicePath(serviceId) });
      router.push(partPath(serviceId, null, "assistant"));
    });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={HOME} title="What do you want to sell?" />
      <Box trace label="Selestial" className="grid gap-4 @2xl/main:p-7">
        <SelLine as="h2" title="Say it in your own words" />
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            begin();
          }}
        >
          <div className="flex items-end gap-2">
            <textarea
              aria-label="What you want to sell"
              rows={1}
              value={text}
              maxLength={4000}
              placeholder="Window cleaning, $8 a window"
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                begin();
              }}
              className={cn(typed, "field-sizing-content max-h-52 min-h-13 flex-1 resize-none rounded-3xl px-5 py-3.5")}
            />
            <button type="submit" aria-label="Write it for me" disabled={!ready || busy} className={cn("grid size-13 shrink-0 cursor-pointer place-items-center rounded-full bg-brand-500 text-white disabled:cursor-default disabled:opacity-50", FOCUS)}>
              <ArrowUp aria-hidden className="size-5" />
            </button>
          </div>
          {ready ? (
            <div className="grid gap-3 @2xl/main:grid-cols-2">
              <Words label="Its name" value={name} max={80} onChange={setNamed} />
              <label className="grid gap-2">
                <span className="font-semibold tracking-[-0.02em] text-strong">Kind of cleaning</span>
                <Select value={category} onValueChange={(next) => setPicked((next ?? "residential") as Category)} options={CATEGORIES.map((id) => ({ value: id, label: CATEGORY_LABELS[id] }))} />
              </label>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {["Window cleaning", "Post-construction clean", "Carpet cleaning"].map((idea) => (
                <button key={idea} type="button" onClick={() => setText(idea)} className={cn("min-h-9 cursor-pointer rounded-full bg-brand-500/[.08] px-3.5 text-sm font-medium text-strong pointer-coarse:min-h-11 dark:bg-brand-500/25", FOCUS)}>
                  {idea}
                </button>
              ))}
            </div>
          )}
          <FormError message={error} />
          {ready ? <Small>Selestial writes it and asks for what’s missing. Each answer uses 1 credit.</Small> : null}
        </form>
      </Box>
      <div className="grid gap-2.5 @3xl/main:grid-cols-3">
        <Row icon={Upload} title="Bring in my prices" detail="Paste a list, or a spreadsheet" href={`${NEW}?mode=import`} />
        <Row icon={TemplateIcon} title="Start from a ready one" detail={`${TEMPLATES.length} to pick from`} href={`${NEW}?mode=template`} />
        <Row icon={Plus} title="Start empty" detail="Fill it in yourself" href={`${NEW}?mode=blank`} />
      </div>
      <Small className="px-1">Nothing is live until you publish it.</Small>
    </div>
  );
}

// ── Ready ones ───────────────────────────────────────────────────────────────────────────────────

const WAYS: Record<Template["methods"][number], string> = { fixed: "One set price", bed_bath: "By rooms", size_bands: "By size", per_area: "By the sq ft", hourly_per_cleaner: "By the hour, each cleaner", hourly_per_crew: "By the hour, the crew", per_unit: "For each one", spaces: "The rooms they pick", recurring_package: "By the month", custom_quote: "After you look" };

function Ready() {
  const { companyId } = useCompany();
  const router = useRouter();
  const start = useMutation(api.services.startDraft);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<Category>("residential");
  const [at, setAt] = useState<Template | null>(null);
  const kinds = KIND_ORDER.filter((id) => TEMPLATES.some((row) => row.category === id));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={ADD} title="Pick one to start from." />
      <Pills label="Kind of cleaning" items={kinds.map((id) => ({ id, label: KIND_WORDS[id] }))} at={kind} onPick={setKind} />
      <ul className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
        {TEMPLATES.filter((row) => row.category === kind).map((row) => (
          <li key={row.id}>
            <OpenButton onClick={() => setAt(row)} className={cn("grid h-full min-h-38 w-full cursor-pointer content-between gap-3 rounded-3xl p-4.5 text-left", PRESS)}>
              <KindTile kind={row.category} />
              <span>
                <span className="block leading-tight font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{row.spec.included.length} tasks. {WAYS[row.methods[0]!]}</span>
              </span>
            </OpenButton>
          </li>
        ))}
      </ul>
      <Small className="px-1">The prices are only examples. You put in your own before anything is live.</Small>
      <Win
        open={at !== null}
        onClose={() => setAt(null)}
        title={at?.name ?? ""}
        lead={at?.blurb}
        foot={
          <div className="grid w-full gap-2">
            <FormError message={error} />
            <Button
              variant="primary"
              size="lg"
              loading={busy}
              onClick={() =>
                at
                  ? void run(async () => {
                      const { serviceId } = await start({ companyId, category: at.category, spec: at.spec, origin: "template", templateId: at.id });
                      router.push(partPath(serviceId, "finish"));
                    })
                  : undefined
              }
            >
              Use this one
            </Button>
          </div>
        }
      >
        {at ? (
          <>
            <ul>
              <Line label="Priced" detail={at.methods.map((method) => WAYS[method]).join(", or ")} />
              <Line label={`${at.spec.included.length} tasks`} detail={at.spec.included.map((item) => item.label).join(", ")} />
              {at.spec.excluded.length ? <Line label="Not included" detail={at.spec.excluded.join(", ")} /> : null}
              {at.spec.addOns.length ? <Line label={`${at.spec.addOns.length} extras`} detail={at.spec.addOns.map((extra) => extra.label).join(", ")} /> : null}
              <Line label="Who goes" detail={at.staffing} />
              {at.spec.requirements.length ? <Line label="You need" detail={at.spec.requirements.map((need) => need.label).join(", ")} /> : null}
            </ul>
            <Small>Its prices are examples. It can’t go live until you put in yours.</Small>
          </>
        ) : null}
      </Win>
    </div>
  );
}

// ── Empty ────────────────────────────────────────────────────────────────────────────────────────

function Blank() {
  const { companyId } = useCompany();
  const router = useRouter();
  const start = useMutation(api.services.startDraft);
  const { busy, error, run } = useRun();
  const [category, setCategory] = useState<Category>("residential");
  const [name, setName] = useState("");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={ADD} title="What is it called?" />
      <Box trace label="A new service" className="@2xl/main:p-7">
        <form
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim())
              void run(async () => {
                const { serviceId } = await start({ companyId, category, spec: { ...blankSpec(category), name: name.trim() }, origin: "manual" });
                router.push(servicePath(serviceId));
              });
          }}
        >
          <Words label="Its name" value={name} max={80} placeholder="Standard clean" onChange={setName} autoFocus />
          <label className="grid gap-2">
            <span className="font-semibold tracking-[-0.02em] text-strong">Kind of cleaning</span>
            <Select value={category} onValueChange={(next) => setCategory((next ?? "residential") as Category)} options={CATEGORIES.map((id) => ({ value: id, label: CATEGORY_LABELS[id] }))} />
          </label>
          <FormError message={error} />
          <Button type="submit" variant="primary" size="lg" className="justify-self-start" loading={busy} disabled={!name.trim()}>
            Start it
          </Button>
        </form>
      </Box>
    </div>
  );
}

// ── 9.11 ─────────────────────────────────────────────────────────────────────────────────────────

const ring = "ring-4 ring-white dark:ring-[#17151f]";
/** The four steps of bringing in a price list, and which one it is at. */
export function BringSteps({ at }: { at: 0 | 1 | 2 | 3 }) {
  const state = (i: number): Stop["at"] => (i < at ? "done" : i === at ? "now" : "next");
  const number = (i: number) => (i < at ? pic.done : pic.count(String(i + 1), i === at));
  return (
    <Flow
      label="Bringing in a price list"
      className="mx-auto w-full max-w-xl"
      stops={[
        { key: "paste", picture: number(0), label: "You paste it", at: state(0) },
        { key: "sort", picture: () => <span aria-hidden className={cn("rounded-full", ring, at < 1 && "opacity-80")}><Sel className="size-10" /></span>, label: "It sorts it", at: state(1) },
        { key: "check", picture: number(2), label: "You check", at: state(2) },
        { key: "drafts", picture: at > 3 ? pic.done : pic.ahead, label: "Drafts", at: state(3) },
      ]}
    />
  );
}

/** Whether pasted words look like a spreadsheet: most lines have the same commas or tabs in them. */
export function looksLikeTable(text: string): boolean {
  const lines = text.split("\n").filter((line) => line.trim());
  if (lines.length < 2) return false;
  return lines.filter((line) => line.includes("\t") || /^[^,]+,[^,]*(,|$)/.test(line)).length > lines.length * 0.7;
}
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function Bring() {
  const { companyId } = useCompany();
  const router = useRouter();
  const create = useMutation(api.servicesImports.create);
  const before = useQuery(api.servicesImports.list, { companyId });
  const { busy, error, run, setError } = useRun();
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [said, setSaid] = useState<"csv" | "text" | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const field = useId();
  const kind = said ?? (looksLikeTable(text) ? "csv" : "text");
  const read = (picked: File) => {
    const tooBig = "That file is too big to read at once. Save only the price list, then try again.";
    if (picked.size > (isXlsx(picked.name, picked.type) ? 5_000_000 : 400_000)) return setError(tooBig);
    if (/\.(pdf|docx?|png|jpe?g|heic|webp)$/i.test(picked.name)) return setError("That kind of file can’t be read here. Pick a spreadsheet, or paste the words.");
    listText(picked).then(
      (words) => {
        if (words.length > 400_000) return setError(tooBig);
        setText(words);
        setName(picked.name);
        setSaid(/\.(csv|xlsx)$/i.test(picked.name) ? "csv" : null);
        setError(null);
      },
      (caught: unknown) => setError(caught instanceof InputNotice ? caught.message : "That file couldn’t be read. Pick it again, or paste the words."),
    );
  };
  const sort = () =>
    void run(async () => {
      const result = await create({ companyId, kind, name: name || (kind === "csv" ? "Spreadsheet" : "Pasted price list"), source: text });
      if (result.state === "failed") setError(result.error);
      else router.push(importPath(result.importId));
    });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={HOME} title="Bring in your prices." />
      <Box trace label="Your price list" className="grid gap-6 @2xl/main:p-7">
        <BringSteps at={0} />
        <div className="grid gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="grid gap-2">
            <label htmlFor={field} className="font-semibold tracking-[-0.02em] text-strong">
              Paste your list
            </label>
            <textarea id={field} rows={8} value={text} placeholder={"Standard clean 2/1  $140\nextra bedroom  $25\nDeep clean  $260\nOven  $35\nWeekly 15% off"} onChange={(event) => setText(event.target.value)} className={cn(typed, "resize-y rounded-2xl p-4 leading-relaxed")} />
          </div>
          <div className="grid gap-2">
            <input
              ref={file}
              type="file"
              accept={SPREADSHEET_ACCEPT}
              className="sr-only"
              aria-label="Pick an Excel, CSV or text file"
              tabIndex={-1}
              onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = "";
                if (picked) read(picked);
              }}
            />
            <button
              type="button"
              onClick={() => file.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const picked = event.dataTransfer.files[0];
                if (picked) read(picked);
              }}
              className={cn("grid min-h-32 cursor-pointer content-center justify-items-center gap-1.5 rounded-2xl border-2 border-dashed border-[#c3b0fb] p-4 text-center hover:bg-brand-500/[.05] @3xl/main:mt-8 dark:border-white/25", FOCUS)}
            >
              <TableIcon aria-hidden className="size-6 text-brand-300" />
              <span className="max-w-full font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{name || "Or a spreadsheet"}</span>
              <span className="text-sm text-muted-foreground">{name ? "Pick another" : "Excel or CSV"}</span>
            </button>
          </div>
        </div>
        {text.trim() ? <Pills label="What it is" items={[{ id: "text", label: "A list" }, { id: "csv", label: "A spreadsheet" }]} at={kind} onPick={setSaid} /> : null}
        <FormError message={error} />
        <Button variant="primary" size="lg" className="w-full @2xl/main:w-auto @2xl/main:justify-self-start" loading={busy} disabled={!text.trim()} onClick={sort}>
          Sort it for me
        </Button>
      </Box>
      <Small className="px-1">It copies your prices and never makes one up. Photos and PDFs can’t be read yet, so paste their words. Uses no credits.</Small>
      {before?.length ? (
        <Box label="Lists you brought in">
          <ul>
            {before.map((row) => (
              <li key={row.id} className={HAIR}>
                <Link href={importPath(row.id)} className={cn("flex min-h-14 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <FilesIcon aria-hidden className="size-5 shrink-0 text-brand-300" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{row.name}</span>
                    <span className="block text-sm text-muted-foreground">{shortDay(row.createdAt)}. {row.rows} {row.rows === 1 ? "row" : "rows"}</span>
                  </span>
                  <Tag on={row.state === "review" && row.pending > 0}>{row.state === "failed" ? "Couldn’t read it" : row.state === "discarded" ? "Set aside" : row.pending ? "To check" : "Done"}</Tag>
                </Link>
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
    </div>
  );
}
