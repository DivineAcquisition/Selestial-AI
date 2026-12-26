"use client";

import { useId, useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { SignedPaper } from "@/components/resources/art";
import { quietTool, solidTool, toolButton } from "@/components/resources/styles";
import { AGREEMENT_KINDS, agreementText, BLANK, blanksOf, KIND_LABEL, pieces, type AgreementKind, type AgreementText, type Filled } from "@/lib/resources/agreement";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { cn } from "@/lib/utils";

const ID = "cleaning-service-agreement";

/** A blank in the middle of a sentence. It grows with what's typed, and the same blank elsewhere fills in with it. */
function Blank({ id, value, after, onChange }: { id: string; value: string; /** The full stop or comma that follows, kept on the same line. */ after: string; onChange: (value: string) => void }) {
  const { label, hint } = BLANK[id];
  return (
    <span className="inline-flex max-w-full items-center align-middle whitespace-nowrap print:inline print:whitespace-normal">
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={hint}
        maxLength={400}
        autoComplete="off"
        className={cn("mx-0.5 h-9 min-w-0 rounded-lg px-2 text-base font-semibold text-strong ring-1 outline-none [field-sizing:content] placeholder:font-medium placeholder:text-[#6d3a68] focus:bg-white focus:ring-2 focus:ring-[#a3379a] print:hidden", value.trim() ? "bg-[#e4f8ec] ring-[#1c7a55]/40" : "bg-[#ffe6f4] ring-[#a3379a]/35")}
        style={{ width: `${Math.min(34, Math.max(6, (value || hint).length + 2))}ch` }}
      />
      <span className="hidden font-semibold print:inline">{value.trim() || "______________"}</span>
      {after}
    </span>
  );
}

export function AgreementTool({ texts, draft }: { texts: AgreementText[]; /** Shown on the page and in every copy until a lawyer has reviewed the words. */ draft: string | null }) {
  const [kind, setKind] = useState<AgreementKind>("regular");
  const [filled, setFilled] = useState<Filled>({});
  const name = useId();
  const text = texts.find((row) => row.kind === kind)!;
  const blanks = blanksOf(text);
  const done = blanks.filter((blank) => filled[blank]?.trim()).length;
  const fill = (blank: string, value: string) => {
    setFilled((before) => ({ ...before, [blank]: value }));
    trackResourceUsed(ID);
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,21rem)] lg:items-start lg:gap-7 print:block">
      <div className="min-w-0">
        <fieldset className="print:hidden">
          <legend className="sr-only">Which agreement?</legend>
          <div className="grid grid-cols-2 gap-2">
            {AGREEMENT_KINDS.map((row) => (
              <label key={row} className="relative cursor-pointer">
                <input type="radio" name={name} checked={row === kind} onChange={() => setKind(row)} className="peer sr-only" />
                <span className="flex min-h-12 items-center justify-center rounded-xl bg-white px-2 text-center text-[15px] font-semibold text-strong ring-1 ring-[#370f35]/20 peer-checked:bg-[#370f35] peer-checked:text-white peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#a3379a] hover:bg-[#ffe6f4] peer-checked:hover:bg-[#370f35]">{KIND_LABEL[row]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {texts.map((row) => (
          <section key={row.kind} hidden={row.kind !== kind} aria-label={`${KIND_LABEL[row.kind]} agreement`} data-agreement={row.kind} className="mt-5 rounded-3xl bg-white p-5 shadow-[0_30px_60px_-40px_rgba(55,15,53,.6)] ring-1 ring-[#370f35]/10 sm:p-9 print:mt-0 print:p-0 print:shadow-none print:ring-0">
            {draft ? <p className="mb-4 rounded-xl bg-[#ffefc4] px-4 py-3 text-[15px] leading-snug font-semibold text-[#3a2300] print:rounded-none print:border print:border-black print:bg-white print:text-xs">{draft}</p> : null}
            <h2 className="font-heading text-2xl font-semibold tracking-tight text-strong sm:text-[1.9rem] print:text-xl">Cleaning service agreement</h2>
            <ol className="mt-5 grid gap-6 print:mt-3 print:gap-3">
              {row.clauses.map((clause, index) => (
                <li key={clause.key} className="break-inside-avoid">
                  <h3 className="font-heading text-lg font-semibold tracking-tight text-[#7d2676] print:text-sm print:text-black">
                    {index + 1}. {clause.title}
                  </h3>
                  <p className={cn("mt-1.5 text-base text-strong sm:text-[17px] print:mt-0.5 print:text-xs print:leading-relaxed", clause.body.includes("{{") ? "leading-[2.5]" : "leading-relaxed")}>
                    {pieces(clause.body).map((piece, at, all) => {
                      // A mark straight after a blank goes with the blank, so it never starts a line on its own.
                      const mark = (text: string | undefined) => /^[.,;]/.exec(text ?? "")?.[0] ?? "";
                      if (piece.blank) return <Blank key={at} id={piece.blank} value={filled[piece.blank] ?? ""} after={mark(all[at + 1]?.text)} onChange={(value) => fill(piece.blank!, value)} />;
                      return <span key={at}>{all[at - 1]?.blank ? piece.text.slice(mark(piece.text).length) : piece.text}</span>;
                    })}
                  </p>
                  {clause.note ? <p className="mt-2 rounded-2xl bg-[#f6f0fb] px-4 py-2.5 text-[15px] leading-snug text-[#4e1f4c] print:hidden">{clause.note}</p> : null}
                </li>
              ))}
            </ol>
            <div className="mt-9 hidden gap-10 text-xs print:grid print:grid-cols-2">
              <p>Company: ______________________ Date: ________</p>
              <p>Customer: ______________________ Date: ________</p>
            </div>
          </section>
        ))}
        <p aria-hidden className="sticky bottom-3 z-10 mt-4 flex items-center gap-4 rounded-2xl bg-[#370f35] px-5 py-3 text-white shadow-lg lg:hidden print:hidden">
          <span className="font-heading text-lg font-semibold whitespace-nowrap tabular-nums">
            {done} of {blanks.length}
          </span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/20">
            <span className="block h-full rounded-full bg-[#ff9fd6] motion-safe:transition-[width]" style={{ width: `${(done / blanks.length) * 100}%` }} />
          </span>
        </p>
      </div>
      <aside className="grid gap-4 rounded-3xl p-5 sm:p-6 lg:sticky lg:top-24 print:hidden" style={agentWash("retention")} aria-label="Your progress">
        <SignedPaper progress={done / blanks.length} />
        <p role="status" className="font-heading text-2xl leading-tight font-semibold tracking-tight">
          {done === 0 ? "Tap a pink box and type" : done === blanks.length ? "Every blank is filled" : `${done} of ${blanks.length} blanks filled`}
        </p>
        <div className="flex flex-wrap gap-2">
          <CopyButton resource={ID} text={() => agreementText(text, filled, draft)} label="Copy it" className={solidTool} />
          <PrintButton resource={ID} className={quietTool} />
          {done > 0 ? (
            <button type="button" onClick={() => setFilled({})} className={cn(toolButton, "px-2 text-[#370f35] hover:underline")}>
              <RotateCcw aria-hidden />
              Clear
            </button>
          ) : null}
        </div>
        <p className="text-[13px] leading-snug">Have a lawyer in your state read it before anyone signs. What you type stays on this page and clears when you close it.</p>
      </aside>
    </div>
  );
}
