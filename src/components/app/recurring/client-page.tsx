"use client";

/** The client's own page for this plan: made and ended here, and what they asked for on it, with the change one press away. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { DIVIDE, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { TRACE } from "@/components/app/glass";
import { Modal } from "@/components/app/modal";
import { Check, LinkIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CheckboxRow, Select } from "@/components/ui/selection";
import { useCopy } from "@/lib/app/clipboard";
import { moment } from "@/lib/app/finance";
import { dayWords } from "@/lib/app/recurring";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addDays } from "../../../../convex/lib/sales/cadence";
import { ChangePlan, type Asked } from "./change";

const CAN = [
  { id: "skip", label: "Ask to skip a visit" },
  { id: "move", label: "Ask for another day" },
  { id: "pause", label: "Ask to pause, and to start again" },
  { id: "end", label: "Ask to end the plan" },
  { id: "extra", label: "Ask for extra work" },
  { id: "money", label: "See their bills and pay them" },
] as const;
type Can = Record<(typeof CAN)[number]["id"], boolean>;

export function ClientPage({ planRef, mayManage, ended }: { planRef: string; mayManage: boolean; ended: boolean }) {
  const { companyId, timezone, role } = useCompany();
  const data = useQuery(api.planLinks.forPlan, { companyId, ref: planRef });
  const plan = useQuery(api.recurring.plan, { companyId, ref: planRef });
  const make = useMutation(api.planLinks.make);
  const address = useMutation(api.planLinks.address);
  const end = useMutation(api.planLinks.end);
  const answer = useMutation(api.planLinks.answer);
  const { copied, copy } = useCopy();
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [can, setCan] = useState<Can>({ skip: true, move: true, pause: true, end: false, extra: true, money: false });
  const [days, setDays] = useState("90");
  const [doing, setDoing] = useState<{ askId: Id<"planAsks">; asked: Asked } | null>(null);
  const [no, setNo] = useState<Id<"planAsks"> | null>(null);
  const [words, setWords] = useState("");
  if (!data || !plan) return null;
  const waiting = data.asks.filter((ask) => ask.state === "waiting");
  const toChange = (ask: (typeof waiting)[number]["ask"]): Asked | null =>
    ask.kind === "skip" ? { kind: "skip", jobId: ask.jobId } : ask.kind === "move" ? { kind: "move", jobId: ask.jobId, day: ask.day } : ask.kind === "pause" ? { kind: "pause", from: ask.from, until: ask.until } : ask.kind === "resume" ? { kind: "resume" } : ask.kind === "end" ? { kind: "end", lastDay: addDays(ask.from, -1) } : null;
  const say = (ask: (typeof waiting)[number]["ask"]) =>
    ask.kind === "skip" ? "Skip a visit" : ask.kind === "move" ? `Move a visit to ${dayWords(ask.day)}` : ask.kind === "pause" ? `Pause from ${dayWords(ask.from)}${ask.until ? ` until ${dayWords(ask.until)}` : ""}` : ask.kind === "resume" ? "Start again" : ask.kind === "end" ? `End from ${dayWords(ask.from)}` : "Extra work";
  return (
    <section aria-label="The client's own page" className="grid gap-3">
      {waiting.length ? (
        <ul className={cn("grid gap-3 rounded-2xl p-3.5", TRACE)}>
          {waiting.map((row) => {
            const change = toChange(row.ask);
            return (
              <li key={row.id} className="grid gap-2">
                <p className="text-sm font-semibold text-strong">They asked: {say(row.ask)}</p>
                {"words" in row.ask && row.ask.words ? <Small>“{row.ask.words}”</Small> : null}
                {mayManage ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" className="pointer-coarse:h-11" onClick={() => (change ? setDoing({ askId: row.id, asked: change }) : void run(() => answer({ companyId, askId: row.id, done: true })))}>
                      {change ? "Look and decide" : "It's arranged"}
                    </Button>
                    <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => setNo(row.id)}>
                      Say no
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-strong">Their own page</h3>
          <Small>{data.live ? `Open until ${moment(data.live.expiresAt, timezone)}${data.taking ? "" : ". Requests are switched off in Settings"}` : data.ready ? "A private link to see this plan and ask for changes." : "Private links aren't set up yet."}</Small>
        </div>
        {mayManage && data.ready && !ended ? (
          <div className="flex flex-wrap gap-2">
            {data.live ? (
              <>
                <Button size="sm" variant="outline" className="pointer-coarse:h-11" loading={busy} onClick={() => void run(async () => copy((await address({ companyId, linkId: data.live!.id })).url))}>
                  {copied ? <Check aria-hidden /> : <LinkIcon aria-hidden />} {copied ? "Copied" : "Copy the link"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="pointer-coarse:h-11"
                  onClick={() => {
                    setCan(data.live!.can);
                    setEditing(true);
                  }}
                >
                  Change
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setEditing(true)}>
                Make their page
              </Button>
            )}
          </div>
        ) : null}
      </div>
      <FormError message={error} />
      <Modal open={editing} onClose={() => setEditing(false)} title="What they can do on their page" description="Nothing changes until someone on your team says yes.">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await make({ companyId, ref: planRef, can, days: Number(days) });
              setEditing(false);
            });
          }}
        >
          <div className={DIVIDE}>
            {CAN.filter((row) => row.id !== "money" || role === "owner").map((row) => (
              <CheckboxRow key={row.id} title={row.label} checked={can[row.id]} onCheckedChange={(next: boolean) => setCan((before) => ({ ...before, [row.id]: next }))} />
            ))}
          </div>
          <Field label="Works for">
            <Select value={days} onValueChange={(next) => setDays(next ?? "90")} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "A year" }]} />
          </Field>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy}>
              {data.live ? "Save" : "Make the page"}
            </Button>
            {data.live ? (
              <Button
                type="button"
                variant="destructive-outline"
                onClick={() =>
                  void run(async () => {
                    await end({ companyId, linkId: data.live!.id });
                    setEditing(false);
                  })
                }
              >
                Close the page
              </Button>
            ) : null}
          </div>
        </form>
      </Modal>
      <Modal open={no !== null} onClose={() => setNo(null)} title="Say no">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await answer({ companyId, askId: no!, done: false, answer: words });
              setWords("");
              setNo(null);
            });
          }}
        >
          <Field label="What their page will say">
            <TextArea rows={2} value={words} onChange={(event) => setWords(event.target.value)} maxLength={300} required />
          </Field>
          <FormError message={error} />
          <Button type="submit" variant="primary" className="justify-self-start" loading={busy} disabled={!words.trim()}>
            Tell them
          </Button>
        </form>
      </Modal>
      <ChangePlan plan={plan} asked={doing?.asked ?? null} onDone={() => void run(() => answer({ companyId, askId: doing!.askId, done: true }))} onClose={() => setDoing(null)} />
    </section>
  );
}
