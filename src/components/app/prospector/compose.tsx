"use client";

/**
 * A draft campaign on one page (docs/prospector/05-campaigns.md §4): say who, see how many were found, read the first
 * email, start. Each word of the sentence, the number found and each part of the pace opens the setting behind it. The
 * start is the same approval as before: only the Owner has it, it covers exactly what is on this page, and what is in its
 * way is said beside it.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Headline } from "@/components/app/one-answer";
import { ArrowRight, Info, Mail, Search, TriangleAlert, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chips, splitList, type CampaignView } from "./campaign-setup";
import { BuildingRow, BuildingThumb } from "./look";
import { AboutEmail, EmailEditor, EmailPaper, OfferPicker } from "./read";
import { ReadinessList } from "./readiness";
import { plural, PROSPECTOR_PATH } from "./shared";

const hour = (h: number) => `${h % 12 === 0 ? 12 : h % 12}`;
export const hoursWords = (from: number, to: number) => `${hour(from)} to ${hour(to)}`;

/** A word of the sentence that opens what is behind it. */
function Word({ children, open, onPress, label }: { children: ReactNode; open: boolean; onPress: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      onClick={onPress}
      className={cn("mx-0.5 inline-block max-w-full rounded-2xl border-b-[3px] px-3 py-0.5 text-left align-baseline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", open ? "border-[#4a22be] bg-[#6838ef] text-white" : "border-brand-500/35 bg-brand-soft text-brand-300 hover:border-brand-500")}
    >
      {children}
    </button>
  );
}

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
const listOf = (words: string[]) => (words.length < 3 ? words.join(" and ") : `${words.slice(0, 2).join(", ")} and ${words.length - 2} more`);

type Part = "who" | "where" | "offer";

export function ComposeCampaign({ campaign }: { campaign: CampaignView }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const saveWho = useMutation(api.prospectorCampaigns.saveWho);
  const saveAsk = useMutation(api.prospectorCampaigns.saveAsk);
  const prepare = useMutation(api.prospectorCampaigns.prepareDrafts);
  const launch = useMutation(api.prospectorCampaigns.launch);
  const audience = useStableQuery(api.prospectorCampaigns.audience, { companyId, id: campaign.id, bucket: "ready" });
  const drafts = useStableQuery(api.prospectorCampaigns.drafts, { companyId, id: campaign.id });
  const { busy, error, run } = useRun();
  const [part, setPart] = useState<Part | null>(null);
  const [targets, setTargets] = useState<string[]>(campaign.targets);
  const [places, setPlaces] = useState(campaign.places.join(", "));
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const path = `${PROSPECTOR_PATH}/campaigns/${campaign.id}`;
  const step = (name: "who" | "which" | "ask" | "when") => `${path}?step=${name}`;
  const labels = campaign.options.targets.filter((row) => campaign.targets.includes(row.key)).map((row) => lower(row.label));
  const emails = drafts?.emails ?? [];
  const ordered = [...emails].sort((a, b) => Number(b.first) - Number(a.first));
  const email = ordered[at % Math.max(1, ordered.length)] ?? null;
  const target = campaign.targets.length === 1 ? campaign.targets[0]! : null;
  const chosen = audience?.chosen ?? campaign.review.recipients;
  const ready = audience?.counts.ready ?? 0;
  const { review, readiness } = campaign;
  const canStart = campaign.isOwner && review.blockers.length === 0 && readiness.can.send && campaign.otherLive === null;
  const press = (id: Part) => () => {
    setPart(part === id ? null : id);
    setTargets(campaign.targets);
    setPlaces(campaign.places.join(", "));
  };
  const saveAudience = () =>
    run(async () => {
      await saveWho({ companyId, id: campaign.id, name: campaign.name, source: campaign.source, targets, roles: campaign.roles, places: splitList(places), exclusions: campaign.exclusions });
      setPart(null);
    });
  const write = (organizationId?: string) =>
    run(async () => {
      await prepare({ companyId, id: campaign.id, ...(organizationId ? { organizationId: organizationId as Id<"prospectorOrganizations"> } : {}), regenerate: organizationId !== undefined });
    });
  const offerWords = campaign.ask === "quote" ? "a quote" : campaign.ask === "both" ? "a walkthrough or a quote" : "a walkthrough";

  return (
    <div className="grid min-w-0 gap-6">
      <Headline
        className="mb-0"
        over={
          <>
            <Link href={PROSPECTOR_PATH} className="hover:text-strong hover:underline">
              Prospector
            </Link>
            , {campaign.name}
          </>
        }
        title={campaign.status === "draft" ? "Say who. I'll write to them." : "Read it, then let it carry on."}
      />
      <div className="grid min-w-0 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] @4xl/main:gap-8">
        <div className="grid min-w-0 gap-4">
          <p className="font-heading text-[1.6rem] leading-[1.65] font-semibold tracking-[-0.035em] text-strong @2xl/main:text-[2rem]">
            Email{" "}
            <Word open={part === "who"} onPress={press("who")} label={`Kinds of business: ${labels.join(", ") || "none chosen"}. Change`}>
              {labels.length ? listOf(labels) : "who?"}
            </Word>{" "}
            in{" "}
            <Word open={part === "where"} onPress={press("where")} label={`Where: ${campaign.places.join(", ") || "your whole service area"}. Change`}>
              {campaign.places.length ? listOf(campaign.places) : "your whole area"}
            </Word>{" "}
            and offer{" "}
            <Word open={part === "offer"} onPress={press("offer")} label={`Offer: ${offerWords}. Change`}>
              {offerWords}
            </Word>
            .
          </p>
          <div ref={panel} className="grid min-w-0 gap-3 empty:hidden">
            {part === "who" || part === "where" ? (
              <form
                className="grid min-w-0 gap-4 rounded-[1.35rem] border border-border bg-card p-4 sm:p-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveAudience();
                }}
              >
                {part === "who" ? (
                  <div className="grid gap-2">
                    <span className="text-sm font-medium text-strong">Kinds of business</span>
                    <Chips label="Kinds of business" options={campaign.options.targets} value={targets} onChange={setTargets} />
                  </div>
                ) : (
                  <Field label="Cities or ZIP codes" hint="Inside your service area. Separate them with commas. Leave empty for your whole area.">
                    <TextInput value={places} onChange={(e) => setPlaces(e.target.value)} placeholder="Evanston, Skokie, 60201" autoFocus />
                  </Field>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!campaign.canManage || (part === "who" && targets.length === 0)}>
                    Save
                  </Button>
                  <Button type="button" variant="ghost" size="lg" render={<Link href={step("who")} />}>
                    Roles, exclusions and more
                  </Button>
                </div>
              </form>
            ) : null}
            {part === "offer" ? (
              <OfferPicker
                campaign={campaign}
                busy={busy}
                onPick={(ask) =>
                  void run(async () => {
                    await saveAsk({ companyId, id: campaign.id, ask, guidance: campaign.guidance });
                    if (emails.length) await prepare({ companyId, id: campaign.id, regenerate: false });
                  })
                }
              />
            ) : null}
          </div>

          <section aria-label="Businesses" className="flex min-w-0 flex-wrap items-center gap-4 rounded-[1.5rem] border border-border bg-card p-4 shadow-(--elevation-xs)">
            <BuildingRow targets={campaign.targets.length ? campaign.targets : [null]} />
            <div className="min-w-0 flex-[1_1_9rem]">
              <p className="text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{audience ? (chosen ? `${chosen} chosen` : ready ? `${ready} found` : "Nobody found yet") : "Looking"}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{chosen ? (ready > chosen ? `Of ${ready} found, every address checked` : "Every address checked") : ready ? "Every address checked" : "Search your area, or bring a list"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {chosen || ready ? (
                <Button size="lg" variant="secondary" render={<Link href={step("which")} />}>
                  Choose
                </Button>
              ) : (
                <>
                  <Button size="lg" variant="primary" render={<Link href={step("who")} />}>
                    <Search className="size-4.5" aria-hidden /> Find them
                  </Button>
                  <Button size="lg" variant="outline" render={<Link href={`${step("who")}&source=upload`} />}>
                    <Upload className="size-4.5" aria-hidden /> My list
                  </Button>
                </>
              )}
            </div>
          </section>

          <ul className="grid grid-cols-3 gap-2.5 sm:gap-3" aria-label="Pace">
            {[
              [String(campaign.schedule.dailyNew), "a day"],
              [String(campaign.schedule.followUps), campaign.schedule.followUps === 1 ? "follow-up" : "follow-ups"],
              [hoursWords(campaign.schedule.sendStartHour, campaign.schedule.sendEndHour), "weekdays"],
            ].map(([value, words]) => (
              <li key={words}>
                <Link href={step("when")} aria-label={`${value} ${words}. Change`} className="block h-full rounded-[1.35rem] border border-border bg-card px-3.5 py-3.5 shadow-(--elevation-xs) hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
                  <span className="block font-heading text-2xl leading-tight font-semibold tracking-[-0.04em] whitespace-nowrap text-strong">{value}</span>
                  <span className="block text-sm text-muted-foreground">{words}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="grid min-w-0 gap-3">
          {!drafts ? (
            <Skeleton className="h-80 rounded-[1.75rem]" />
          ) : email ? (
            <>
              {editing ? <EmailEditor key={email.organizationId} campaignId={campaign.id} email={email} onDone={() => setEditing(false)} /> : <EmailPaper email={email} target={target} />}
              {!editing ? (
                <div className="flex flex-wrap gap-2">
                  {campaign.canManage ? (
                    <>
                      <Button size="lg" variant="outline" className="flex-1" onClick={() => setEditing(true)}>
                        Edit
                      </Button>
                      <Button size="lg" variant="outline" className="flex-1" loading={busy} onClick={() => void write(email.organizationId)}>
                        Write it again
                      </Button>
                    </>
                  ) : null}
                  {ordered.length > 1 ? (
                    <Button size="lg" variant="secondary" onClick={() => setAt((at + 1) % ordered.length)} aria-label={`Next email, ${(at % ordered.length) + 1} of ${ordered.length} shown`}>
                      Next
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <AboutEmail key={`about-${email.organizationId}`} email={email} />
              <Link href={step("ask")} className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                {ordered.length > 1 ? "Read them" : "Read it"} full size <ArrowRight className="size-4" aria-hidden />
              </Link>
            </>
          ) : (
            <section aria-label="The email" className="grid min-h-72 content-center justify-items-center gap-4 rounded-[1.75rem] border border-dashed border-brand-500/35 bg-brand-soft/45 p-6 text-center">
              <BuildingThumb target={target} size="lg" />
              <p className="max-w-xs text-base text-foreground">{chosen ? "Ready to write. Reading them sends nothing." : "The first email shows here once you choose who gets it."}</p>
              {chosen ? (
                <Button size="lg" variant="primary" loading={busy} disabled={!campaign.canManage} onClick={() => void write()}>
                  Write the emails
                </Button>
              ) : null}
            </section>
          )}
        </div>
      </div>

      <FormError message={error} />
      <section aria-label="Start" className="grid min-w-0 gap-4">
        {review.blockers.length || campaign.otherLive || !readiness.can.send ? (
          <div className="grid gap-3 rounded-[1.35rem] border border-warning/40 bg-warning/5 p-4 sm:p-5">
            <p className="text-base font-semibold text-strong">Before it can start</p>
            <ul className="grid gap-1.5 text-sm text-foreground">
              {campaign.otherLive ? (
                <li className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
                  <span>
                    <Link className="font-medium text-brand-300 hover:underline" href={`${PROSPECTOR_PATH}/campaigns/${campaign.otherLive.id}`}>
                      {campaign.otherLive.name}
                    </Link>{" "}
                    is running. Only one campaign sends at a time: pause and archive it first.
                  </span>
                </li>
              ) : null}
              {review.blockers.map((words) => (
                <li key={words} className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> {words}
                </li>
              ))}
            </ul>
            {!readiness.can.send ? <ReadinessList readiness={{ ...readiness, checks: readiness.checks.filter((check) => check.status !== "ready") }} back={path} compact /> : null}
          </div>
        ) : null}
        {campaign.isOwner ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
            <Button
              size="xl"
              variant="primary"
              className="min-h-14 rounded-2xl px-6 text-lg max-sm:w-full"
              loading={busy}
              disabled={!canStart || editing}
              onClick={() =>
                void run(async () => {
                  await launch({ companyId, id: campaign.id, hash: review.hash });
                  router.replace(path);
                })
              }
            >
              <Mail className="size-5" aria-hidden /> {campaign.status !== "draft" ? "Approve and carry on" : review.recipients ? `Start with ${plural(review.recipients, "business", "businesses")}` : "Start emailing"}
            </Button>
            <p className="min-w-0 flex-[1_1_16rem] text-sm text-muted-foreground">
              {canStart ? `${review.words} ` : ""}Emails stop for anyone who replies, and you can pause any time.
            </p>
          </div>
        ) : (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> Only the Owner starts a campaign. Everything here is saved for them to read.
          </p>
        )}
      </section>
    </div>
  );
}
