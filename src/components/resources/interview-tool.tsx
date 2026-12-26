"use client";

import { useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { quietTool, solidTool, toolButton } from "@/components/resources/styles";
import { Caddy } from "@/components/resources/art";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { interviewText, QUESTIONS, SCORES, type Score } from "@/lib/resources/interview";
import { cn } from "@/lib/utils";

const ID = "cleaner-interview-questions";

export function InterviewTool() {
  const [scores, setScores] = useState<Record<string, Score>>({});
  const given = QUESTIONS.map((question) => scores[question.id] ?? null);
  const asked = given.filter((score) => score !== null).length;
  const total = given.reduce<number>((sum, score) => sum + (score ?? 0), 0);
  const score = (id: string, value: Score) => {
    setScores((before) => ({ ...before, [id]: value }));
    trackResourceUsed(ID);
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-7 print:block">
      <div className="min-w-0">
        <p className="mb-4 hidden gap-6 text-xs print:flex">
          <span>Name: ______________________</span>
          <span>Date: ____________</span>
          <span>Interviewer: ________________</span>
        </p>
        <ol className="grid gap-4 print:gap-2.5">
          {QUESTIONS.map((question, index) => (
            <li key={question.id} data-question={question.id} className="rounded-3xl bg-white p-5 ring-1 ring-[#063527]/12 sm:p-6 print:break-inside-avoid print:p-0 print:ring-0">
              <p className="text-sm font-semibold text-[#0d6b4b] print:text-xs">
                {index + 1}. {question.topic}
              </p>
              <h3 className="mt-0.5 font-heading text-xl leading-snug font-semibold tracking-tight text-balance text-strong sm:text-2xl print:text-sm">{question.ask}</h3>
              <dl className="mt-3 grid gap-2 text-[15px] leading-relaxed print:mt-1 print:gap-0 print:text-[11px] print:leading-snug">
                <div className="rounded-2xl bg-[#e0f8ea] px-4 py-2.5 text-[#063527] print:bg-white print:p-0">
                  <dt className="inline font-semibold">A good answer: </dt>
                  <dd className="inline">{question.good}</dd>
                </div>
                <div className="px-4 text-[#4d4862] print:p-0">
                  <dt className="inline font-semibold">Listen for: </dt>
                  <dd className="inline">{question.listen}</dd>
                </div>
              </dl>
              <fieldset className="mt-4 print:mt-1">
                <legend className="sr-only">Score for question {index + 1}</legend>
                <div className="grid grid-cols-3 gap-2 print:flex print:gap-6">
                  {SCORES.map((option) => (
                    <label key={option.value} className="cursor-pointer">
                      <input type="radio" name={`score-${question.id}`} checked={scores[question.id] === option.value} onChange={() => score(question.id, option.value)} className="peer sr-only" />
                      <span className="flex min-h-11 items-center justify-center rounded-xl bg-white px-2 text-center text-[14px] font-semibold text-strong ring-1 ring-[#063527]/25 peer-checked:bg-[#063527] peer-checked:text-white peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#0d6b4b] hover:bg-[#e0f8ea] peer-checked:hover:bg-[#063527] sm:text-[15px] print:min-h-0 print:gap-1.5 print:p-0 print:text-[11px] print:ring-0 print:peer-checked:bg-white print:peer-checked:text-black">
                        <span aria-hidden className="hidden size-3 border border-black print:inline-block" />
                        {option.label}
                        <span className="hidden print:inline">({option.value})</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
        <p aria-hidden className="sticky bottom-3 z-10 mt-4 flex items-center justify-between rounded-2xl bg-[#063527] px-5 py-3 text-white shadow-lg lg:hidden print:hidden">
          <span className="text-sm">
            {asked} of {QUESTIONS.length} asked
          </span>
          <span className="font-heading text-2xl font-semibold tabular-nums">
            {total}/{QUESTIONS.length * 2}
          </span>
        </p>
      </div>
      <aside className="grid gap-4 rounded-3xl p-5 sm:p-6 lg:sticky lg:top-24 print:hidden" style={agentWash("recruiter")} aria-label="The scorecard">
        <Caddy scores={given} />
        <div role="status">
          <p className="font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.04em] tabular-nums">
            {total}
            <span className="text-2xl"> out of {QUESTIONS.length * 2}</span>
          </p>
          <p className="mt-1.5 text-[15px] font-medium">{asked === 0 ? "Score each answer and the caddy fills up." : asked < QUESTIONS.length ? `${asked} of ${QUESTIONS.length} asked so far.` : "All eight asked. Compare it with everyone else you see."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton resource={ID} label="Print a scorecard" className={solidTool} />
          <CopyButton resource={ID} text={interviewText} label="Copy" className={quietTool} />
          {asked > 0 ? (
            <button type="button" onClick={() => setScores({})} className={cn(toolButton, "px-2 text-[#063527] hover:underline")}>
              <RotateCcw aria-hidden />
              Next person
            </button>
          ) : null}
        </div>
        <p className="text-[13px] leading-snug">A score helps you compare. You make the decision. Scores stay on this page and clear when you close it.</p>
      </aside>
    </div>
  );
}
