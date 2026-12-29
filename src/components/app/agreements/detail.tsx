"use client";

/**
 * One agreement: the paper on the right, and on the left what is so now and the one thing to press (turns.tsx). The same page a
 * link from Chat, a client, a worker or a visit opens. Everything else it holds opens at the side (sides.tsx), and its versions
 * are at ?view=history. An earlier version is at ?version=, to read only.
 */
import { useMutation } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { factsOf, signingsFor } from "@/components/app/agreements/facts";
import { HistoryView } from "@/components/app/agreements/history";
import { BackLink, Parts, RoundPress, StepLine, Who } from "@/components/app/agreements/look";
import { BigPaper, Blank, FactLine } from "@/components/app/agreements/paper";
import { AgreementSide, type SideId } from "@/components/app/agreements/sides";
import { useAnswers } from "@/components/app/agreements/terms";
import { TurnPanel } from "@/components/app/agreements/turns";
import type { Detail } from "@/components/app/agreements/types";
import { Words } from "@/components/app/agreements/document";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { FIGURE } from "@/components/app/glass";
import { CalendarIcon, Clock, Download, ListChecks, Lock, MoreHorizontal, NotebookPenIcon, SignatureIcon, Sparkles } from "@/components/icons";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { howOften, priceOf, shortDay, withWhom } from "@/lib/app/agreement-words";
import { ACCESS, AGREEMENTS_ROOT, agreementPath, when } from "@/lib/app/agreements";
import { chatLink } from "@/lib/app/chat/links";
import { useRetryKey } from "@/lib/app/retry-key";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { markdownToPdf } from "../../../../convex/lib/agreements/pdf";

function save(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Written 0, read 1, out to sign 2, signed 3. */
function stepOf(detail: Detail): 0 | 1 | 2 | 3 {
  if (detail.workflow === "signed" || detail.provenance !== "unsigned") return 3;
  if (detail.workflow === "draft" || detail.workflow === "needs_review") return detail.readiness.missing.length ? 0 : 1;
  return 2;
}

export function AgreementDetail({ agreementId }: { agreementId: string }) {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const asked = Number(params.get("version"));
  const detail = useStableQuery(api.companyAgreements.get, { companyId, agreementId, version: Number.isInteger(asked) && asked > 0 ? asked : undefined });
  if (!detail || detail.id !== agreementId)
    return (
      <div aria-busy className="grid gap-5">
        <Skeleton className="h-12 w-72 rounded-xl" />
        <div className="grid gap-5 @4xl/main:grid-cols-2">
          <Skeleton className="h-72 rounded-3xl" />
          <Skeleton className="h-112 rounded-2xl" />
        </div>
      </div>
    );
  return params.get("view") === "history" ? <HistoryView detail={detail} /> : <Agreement detail={detail} />;
}

function Agreement({ detail }: { detail: Detail }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const exporter = useMutation(api.companyAgreements.exportVersion);
  const send = useMutation(api.chat.send);
  const adopt = useMutation(api.companyAgreements.adoptConversation);
  const chatKey = useRetryKey("agreement");
  const { busy, error, run } = useRun();
  const [side, setSide] = useState<SideId | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const editable = detail.capabilities.canEdit && !["sent", "partially_signed", "signed"].includes(detail.workflow) && !detail.archived && detail.isCurrent;
  const answers = useAnswers(detail, editable);
  const open = (next: SideId, key?: string) => (setFocus(key ?? null), setSide(next));

  const download = () =>
    void run(async () => {
      const out = await exporter({ companyId, agreementId: detail.id, version: detail.version.version, format: "pdf" });
      const time = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, dateStyle: "long", timeStyle: "short" }).format(new Date(at));
      const signed = out.signatures.length ? `\n\n## Signed\n\n${out.signatures.map((row) => `${row.typedName}${row.typedName.trim() === row.name.trim() ? "" : ` (for ${row.name})`}, ${row.aheadAt ? `signed ahead on ${time(row.aheadAt)} and added on ${time(row.at)}` : time(row.at)}`).join("\n\n")}` : "";
      save(markdownToPdf(out.markdown + signed, { title: out.title, footer: out.footer }), `${out.title.replace(/[^\w.-]+/g, "-").slice(0, 60)}-v${out.version}.pdf`);
    });
  const ask = () =>
    void run(async () => {
      const text = `Help me with my agreement "${detail.title}" (agreement id ${detail.id}). Read it, tell me what is still open, and ask me the next questions.`;
      const sent = await send({ companyId, text, clientKey: chatKey.key(text), page: agreementPath(detail.id) });
      await adopt({ companyId, agreementId: detail.id, conversationId: sent.conversationId });
      chatKey.done();
      router.push(chatLink({ kind: "general", id: sent.conversationId }));
    });

  const name = withWhom(detail);
  const notes = detail.comments.filter((row) => !row.resolved).length;
  const at = stepOf(detail);
  const later = detail.standing.kind === "starts_later" && detail.lifecycle.effectiveOn ? shortDay(detail.lifecycle.effectiveOn, detail.today) : undefined;
  const over = ["expired", "terminated", "superseded"].includes(detail.lifecycle.status);
  const often = howOften(detail.money.frequency);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {answers.leave}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-4 @3xl/main:gap-x-6">
        <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
          <BackLink href={AGREEMENTS_ROOT} label="Agreements" />
          <Who name={name} className="size-11 text-[0.95rem]" />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[1.05rem] leading-tight font-semibold tracking-[-0.025em] text-strong">
              <span className="truncate">{name}</span>
              {detail.access !== "company" ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={ACCESS[detail.access]} /> : null}
            </p>
            <p className="truncate text-sm text-muted-foreground">
              {detail.title === name ? detail.typeLabel : detail.title}
              {often ? `, ${often.toLowerCase()}` : ""}
            </p>
          </div>
        </div>
        <StepLine at={at} after={later} last={over ? "Ended" : detail.lifecycle.status === "none" ? "Signed" : undefined} className="order-last basis-full @3xl/main:order-none @3xl/main:basis-80" />
        <div className="flex shrink-0 gap-2">
          {detail.capabilities.archiveExport ? (
            <span className="hidden @xl/main:block">
              <RoundPress icon={Download} label="Download as a PDF" disabled={busy} onPress={download} />
            </span>
          ) : null}
          {detail.conversation?.id ? (
            <span className="hidden @xl/main:block">
              <RoundPress icon={Sparkles} label="Open its chat" href={chatLink({ kind: "general", id: detail.conversation.id })} />
            </span>
          ) : detail.capabilities.canEdit ? (
            <span className="hidden @xl/main:block">
              <RoundPress icon={Sparkles} label="Ask Selestial about it" disabled={busy} onPress={ask} />
            </span>
          ) : null}
          <RoundPress icon={MoreHorizontal} label="More" onPress={() => open("more")} />
        </div>
      </header>
      <FormError message={error} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <div className="grid min-w-0 content-start gap-5 @4xl/main:sticky @4xl/main:top-20">
          <TurnPanel key={`${detail.id}:${detail.standing.kind}:${detail.version.version}`} detail={detail} open={open} answers={answers} editable={editable} />
          <Parts
            label="Parts of this agreement"
            parts={[
              { icon: ListChecks, label: "Answers", onPress: () => open("answers"), count: answers.changed.length || undefined },
              { icon: SignatureIcon, label: "Who signs", onPress: () => open("who") },
              { icon: CalendarIcon, label: "Dates", onPress: () => open("dates") },
              { icon: NotebookPenIcon, label: "Notes", onPress: () => open("notes"), count: notes || undefined },
              { icon: Clock, label: "History", href: `${agreementPath(detail.id)}?view=history` },
            ]}
          />
        </div>
        <Paper detail={detail} editable={editable} ask={editable ? (key) => open("answers", key) : undefined} />
      </div>
      <AgreementSide side={side} focus={focus} onClose={() => setSide(null)} detail={detail} editable={editable} answers={answers} onOpen={open} download={download} downloading={busy} ask={ask} />
    </div>
  );
}

/** The paper: its short version, or every word. An upload and an earlier version have only their words. */
function Paper({ detail, editable, ask }: { detail: Detail; editable: boolean; ask?: (key: string) => void }) {
  const { timezone } = useCompany();
  const facts = detail.isCurrent ? factsOf(detail, ask) : [];
  const [view, setView] = useState<"short" | "words">("short");
  const at = facts.length ? view : "words";
  const price = priceOf(detail.money);
  const priced = (detail.sections as { questions: { key: string }[] }[]).some((section) => section.questions.some((q) => q.key === "pricePerVisitCents"));
  return (
    <BigPaper
      over={detail.typeLabel}
      signings={signingsFor(detail, timezone)}
      className="@4xl/main:min-h-150"
      view={
        facts.length ? (
          <SegmentedControl hideLabel label="How much to read" density="compact" value={at} onChange={setView} options={[{ id: "short", label: "Short" }, { id: "words", label: "Every word" }]} />
        ) : (
          <span className="text-sm text-muted-foreground">{when(detail.version.createdAt, timezone)}</span>
        )
      }
    >
      <div hidden={at !== "short"}>
        <p className="mt-4 mb-4 flex min-h-11 flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {price ? (
            <>
              <span className={cn("text-[2.6rem] leading-none font-semibold tracking-[-0.055em]", FIGURE)}>{price.figure}</span>
              <span className="text-[0.95rem] text-muted-foreground">{price.unit}</span>
            </>
          ) : priced ? (
            <>
              <Blank large onPress={ask ? () => ask("pricePerVisitCents") : undefined}>
                Price
              </Blank>
              <span className="text-[0.95rem] text-muted-foreground">a visit</span>
            </>
          ) : (
            <span className="text-[1.6rem] leading-tight font-semibold tracking-[-0.04em] text-strong">{detail.title}</span>
          )}
        </p>
        <ul aria-label="What it says, in short">
          {facts.map((fact, index) => (
            <FactLine key={index} {...fact} />
          ))}
        </ul>
        <p className="border-t border-[rgb(33_26_53/.08)] pt-3 text-sm text-muted-foreground dark:border-white/10">
          The short version is only a guide.{" "}
          <button type="button" className="font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300" onClick={() => setView("words")}>
            Every word
          </button>{" "}
          is what gets signed.
        </p>
      </div>
      {/* Kept while the short version shows, so words being changed aren't lost by looking away. */}
      <div hidden={at !== "words"}>
        <Words detail={detail} editable={editable} />
      </div>
    </BigPaper>
  );
}
