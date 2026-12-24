"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Section, ToneBadge } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/app/agentic";
import { entryPath, KNOWLEDGE_ROOT, whenTime } from "@/lib/app/knowledge";
import { InputNotice } from "@/lib/app/request-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Item = NonNullable<ReturnType<typeof useQuery<typeof api.knowledgePreview.list>>>["items"][number];

/**
 * Test what Selestial knows: ask as Chat or an agent would be asked, and see the answer it would give from approved
 * knowledge only, with the entries it rests on. One credit per answer, like a Chat answer; free when nothing
 * approved applies. Questions worth keeping are re-checked for free when knowledge changes.
 */
export function TestKnowledge() {
  const { companyId } = useCompany();
  const data = useQuery(api.knowledgePreview.list, { companyId });
  const ask = useMutation(api.knowledgePreview.ask);
  const [reader, setReader] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const { busy, error, run } = useRun();
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  const chosen = reader ?? data.readers[0]?.value ?? "chat";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid content-start gap-4">
        <form
          className="grid gap-3 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5"
          aria-label="Test a question"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await ask({ companyId, question, reader: chosen as never });
              if (result.ok) setQuestion("");
              else throw new InputNotice(result.message);
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <Field label="Answer as">
              <Select value={chosen} options={data.readers.map((r) => ({ value: r.value, label: r.label }))} onValueChange={(value) => setReader(value)} />
            </Field>
            <Field label="Question" hint="As a client, applicant or teammate would ask it.">
              <TextArea value={question} onChange={(event) => setQuestion(event.target.value)} rows={2} maxLength={500} placeholder="Do you bring your own supplies?" />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="sm" disabled={busy || !question.trim()}>
              Ask
            </Button>
            <p className="text-xs text-muted-foreground">1 credit per answer, like a Chat answer. Free when nothing approved applies, and never charged when it fails.</p>
          </div>
          <FormError message={error} />
        </form>
        {data.items.length === 0 ? (
          <EmptyState title="No test questions yet" detail="Ask the questions your clients, applicants and crew ask, and see what Selestial would answer." />
        ) : (
          <ul className="grid gap-3">
            {data.items.map((item) => (
              <PreviewCard key={item.id} item={item} canKeep={data.canKeep} />
            ))}
          </ul>
        )}
      </div>
      {data.canKeep ? <KeptQuestions /> : null}
    </div>
  );
}

function PreviewCard({ item, canKeep }: { item: Item; canKeep: boolean }) {
  const { companyId, timezone } = useCompany();
  const keep = useMutation(api.knowledgePreview.keep);
  const remove = useMutation(api.knowledgePreview.remove);
  const { busy, error, run } = useRun();
  return (
    <li className="grid gap-2 rounded-2xl border border-border bg-card px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm font-semibold text-strong">&ldquo;{item.question}&rdquo;</p>
        <span className="text-xs text-muted-foreground">
          {item.readerLabel} · {whenTime(item.at, timezone)}
        </span>
      </div>
      {item.status === "answering" ? (
        <p className="text-sm text-muted-foreground" role="status">
          Selestial is answering…
        </p>
      ) : item.status === "nothing" ? (
        <div className="grid gap-1 text-sm">
          <p className="text-strong">Nothing approved answers this, so {item.readerLabel} would say so and not guess.</p>
          <p className="text-xs text-muted-foreground">
            {item.note}{" "}
            <Link href={`${KNOWLEDGE_ROOT}/new`} className="font-medium text-brand-600 hover:underline">
              Teach it
            </Link>
          </p>
        </div>
      ) : item.status === "failed" ? (
        <p className="text-sm text-muted-foreground">{item.note}</p>
      ) : item.withheld ? (
        <p className="text-sm text-muted-foreground">The knowledge this answer used has changed, or you can no longer see it, so the answer is hidden. Ask again to see today&apos;s answer.</p>
      ) : (
        <div className="grid gap-2 text-sm">
          {item.unsure ? <ToneBadge tone="warning">Only partly answered</ToneBadge> : null}
          <p className="whitespace-pre-line text-strong">{item.answer}</p>
          {item.cited.length ? (
            <p className="text-xs text-muted-foreground">
              From{" "}
              {item.cited.map((c, index) => (
                <span key={c.entryId}>
                  {index ? ", " : ""}
                  <Link href={entryPath(c.entryId)} className="font-medium text-brand-600 hover:underline">
                    {c.title}
                  </Link>{" "}
                  (version {c.version})
                </span>
              ))}
            </p>
          ) : null}
        </div>
      )}
      {item.playbook.length ? <p className="text-xs text-muted-foreground">Playbook settings that apply: {item.playbook.join(" · ")}</p> : null}
      {item.conflicts.length ? <p className="text-xs text-warning-foreground">Entries disagree: {item.conflicts.join(" ")}</p> : null}
      {item.status !== "answering" ? (
        <div className="flex flex-wrap items-center gap-2">
          {canKeep && !item.kept ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => keep({ companyId, previewId: item.id }))}>
              Keep as a test question
            </Button>
          ) : null}
          {item.kept ? <ToneBadge tone="info">Kept as a test question</ToneBadge> : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => remove({ companyId, previewId: item.id }))}>
            Remove
          </Button>
          {item.charged ? <span className="text-xs text-muted-foreground">{item.charged} credit</span> : null}
          <FormError message={error} />
        </div>
      ) : null}
    </li>
  );
}

/** Kept questions: whether the knowledge each needs is still found. Re-checked for free after changes. */
function KeptQuestions() {
  const { companyId } = useCompany();
  const questions = useQuery(api.knowledgePreview.questions, { companyId });
  const check = useMutation(api.knowledgePreview.check);
  const remove = useMutation(api.knowledgePreview.removeQuestion);
  const { busy, error, run } = useRun();
  return (
    <Section
      title="Test questions"
      aside={
        questions?.length ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => check({ companyId }))}>
            Check now
          </Button>
        ) : null
      }
    >
      {questions === undefined ? (
        <Skeleton className="h-24" />
      ) : questions.length === 0 ? (
        <p className="text-muted-foreground">Keep the questions that matter. Selestial re-checks them for free whenever approved knowledge changes, and shows any that no longer find what they need.</p>
      ) : (
        <ul className="grid gap-2">
          {questions.map((q) => (
            <li key={q.id} className="grid gap-1 border-b border-border pb-2 last:border-b-0">
              <p className="flex flex-wrap items-center gap-1.5">
                {q.ok === false ? <ToneBadge tone="warning">Needs a look</ToneBadge> : <ToneBadge tone="success">OK</ToneBadge>}
                <span className="text-xs text-muted-foreground">{q.readerLabel}</span>
              </p>
              <p className="text-strong">{q.question}</p>
              {q.expected.length ? <p className="text-xs text-muted-foreground">Needs: {q.expected.map((e) => `${e.title}${e.live ? "" : " (not in use)"}`).join(", ")}</p> : <p className="text-xs text-muted-foreground">Expects no answer yet.</p>}
              <button type="button" className="justify-self-start text-xs text-muted-foreground hover:text-strong" disabled={busy} onClick={() => void run(() => remove({ companyId, questionId: q.id as Id<"knowledgeEvalQuestions"> }))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormError message={error} />
    </Section>
  );
}
