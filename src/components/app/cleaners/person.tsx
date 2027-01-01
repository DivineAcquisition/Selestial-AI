"use client";

/**
 * One cleaner (docs/cleaners/03-pages.md): whether they can work, in a sentence; the one thing to fix, if there is one;
 * and a door to each part of their record, saying what it holds right now. The same on their page and beside the
 * directory. Every part the page had is behind a door, and "All details" keeps the rest.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { Door, Doors } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { BIG, Glass, IconTile, TRACE, WHITE } from "@/components/app/white-glass";
import { ArrowLeft, CalendarIcon, ChevronDown, FileText, HistoryIcon, Phone, Sparkles, ThumbsUp, TriangleAlert, User, Wallet, type LucideIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Avatar, ENGAGEMENT_WORDS } from "./bits";
import { AttentionList, DetailsCards, ProfileActions, SectionBody, type Profile } from "./profile";
import { profilePath, SECTIONS, type SectionId } from "./state";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Whether they can work, as a sentence. */
export function standing(profile: Profile): string {
  if (profile.status === "ended") return "No longer working here.";
  if (profile.status === "suspended") return "Suspended.";
  if (profile.status === "paused") return "Taking a break.";
  if (profile.readiness.state === "ready") return "Ready to work.";
  return profile.status === "onboarding" ? "Almost there." : "Can’t work yet.";
}

/** Their own next step is the press to make: someone who is ready to start, or back from a break. Otherwise what needs fixing comes first. */
const leads = (profile: Profile) => profile.viewer.manager && (profile.status === "paused" || (profile.status === "onboarding" && profile.readiness.blockers.length === 0));

function Hero({ profile, compact, onSection }: { profile: Profile; compact: boolean; onSection: (section: SectionId) => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const setStatus = useMutation(api.cleanerProfile.setEngagementStatus);
  const { busy, error, run } = useRun();
  const next = profile.upcoming.find((row) => row.status === "accepted");
  const missing = profile.readiness.blockers;
  const line =
    profile.status === "ended" || profile.status === "suspended" || profile.status === "paused"
      ? "Not offered new work."
      : missing.length > 0
        ? `Needs ${missing[0].label.toLowerCase()}${missing.length > 1 ? ` and ${missing.length - 1} more` : ""}.`
        : profile.status === "onboarding"
          ? "Everything needed is in. A person makes them active."
          : next && now
            ? `Next: ${next.label.split(",")[0]}, ${whenLabel(next.startsAt, now, timezone)}`
            : "Nothing booked in the next three weeks.";
  const make = (status: "ready" | "paused") => void run(() => setStatus({ companyId, cleanerId: profile.cleanerId, status }));
  const manager = profile.viewer.manager;
  return (
    <Glass label={profile.name} trace={leads(profile)}>
      <div className={cn("grid gap-5 p-5", !compact && "@2xl/main:grid-cols-[auto_minmax(0,1fr)_auto] @2xl/main:items-center @2xl/main:gap-6 @2xl/main:p-6")}>
        <Avatar name={profile.name} initials={profile.initials} photoUrl={profile.photoUrl} size="xl" className={cn(!compact && "@2xl/main:size-24 @2xl/main:text-3xl")} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-strong">
            {profile.name} <span className="text-muted-foreground">· {ENGAGEMENT_WORDS[profile.engagement]}{profile.subcontractor ? `, ${profile.subcontractor.name}` : ""}</span>
          </p>
          <h1 className={cn("mt-1", BIG)}>
            <span className="sr-only">{profile.name}: </span>
            {standing(profile)}
          </h1>
          <p className="mt-1.5 text-base leading-snug text-muted-foreground">{line}</p>
          {profile.rehireRestricted ? <Badge variant="warning" className="mt-2">Rehire restricted</Badge> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {manager && profile.status === "onboarding" && missing.length === 0 ? (
            <Button size="lg" variant="primary" disabled={busy} onClick={() => make("ready")}>
              Make active
            </Button>
          ) : missing.length > 0 && profile.status !== "ended" ? (
            <Button size="lg" variant={profile.attention.length ? "outline" : "primary"} onClick={() => onSection("onboarding")}>
              See what’s missing
            </Button>
          ) : null}
          {manager && profile.status === "paused" ? (
            <Button size="lg" variant="primary" disabled={busy} onClick={() => make("ready")}>
              Bring them back
            </Button>
          ) : null}
          {profile.phone ? (
              <Button size="lg" variant={missing.length > 0 || profile.status !== "ready" || profile.attention.length ? "outline" : "primary"} render={<a href={`tel:${profile.phone.replace(/[^\d+]/g, "")}`} />}>
                <Phone className="size-4" aria-hidden /> Call {firstName(profile.name)}
              </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <div className="px-5 pb-5 @2xl/main:px-6">
          <FormError message={error} />
        </div>
      ) : null}
    </Glass>
  );
}

/** The first thing that needs a person, with its button. The others open under it with their evidence. */
function FixFirst({ profile, onSection }: { profile: Profile; onSection: (section: SectionId) => void }) {
  const openJob = useDetail();
  const [open, setOpen] = useState(false);
  const [first, ...others] = profile.attention;
  if (!first) return null;
  const job = first.evidence.find((row) => row.jobId)?.jobId;
  const urgent = first.severity === "urgent" || Boolean(job);
  return (
    <section aria-label="Needs you" className="grid gap-3">
      <div className={cn("flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-2xl px-4 py-3.5", WHITE, !leads(profile) && TRACE)}>
        <IconTile icon={TriangleAlert} className={urgent ? "bg-destructive/10 text-destructive-foreground dark:bg-destructive/15" : undefined} />
        <div className="min-w-0 flex-1 basis-52">
          <h2 className="text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{first.title}</h2>
          <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{first.detail}</p>
        </div>
        <Button variant={leads(profile) ? "outline" : "primary"} size="sm" className="max-sm:order-last max-sm:h-11 max-sm:w-full" onClick={() => (job ? openJob({ kind: "job", id: job as Id<"jobs"> }) : onSection(first.section === "overview" ? "onboarding" : (first.section as SectionId)))}>
          Fix it
        </Button>
        {others.length > 0 || first.selestial ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {others.length > 0 ? `${others.length} more` : "More"}
            <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? <AttentionList profile={profile} onSection={onSection} /> : null}
    </section>
  );
}

type Way = { id: SectionId; icon: LucideIcon; title: string; detail: string; flag?: string | null; aside?: React.ReactNode };

function Bar({ met, total }: { met: number; total: number }) {
  return (
    <span aria-hidden className="hidden h-2 w-14 shrink-0 overflow-hidden rounded-full bg-brand-soft min-[420px]:block">
      <span className="block h-full rounded-full bg-brand-500" style={{ width: `${total ? (met / total) * 100 : 0}%` }} />
    </span>
  );
}

/** Each part of the record, saying what it holds right now. Pay and performance keep their own access rules inside. */
export function waysIn(profile: Profile): Way[] {
  const { readiness, availability, upcoming } = profile;
  const offers = upcoming.filter((row) => row.status !== "accepted").length;
  const booked = upcoming.length - offers;
  const { met, total } = readiness.progress;
  const waiting = profile.requirements.filter((row) => row.state === "awaiting_review").length;
  const list = (items: string[], max: number) => `${items.slice(0, max).join(", ")}${items.length > max ? ` and ${items.length - max} more` : ""}`;
  const crews = profile.crews.filter((crew) => crew.current && crew.kind === "permanent").map((crew) => crew.name);
  return [
    { id: "availability", icon: CalendarIcon, title: "Schedule", detail: `${availability.summary}${booked ? `. ${plural(booked, "visit")} ahead` : ""}`, flag: offers ? `${plural(offers, "offer")} waiting` : null },
    { id: "onboarding", icon: FileText, title: "Paperwork", detail: total ? `${met} of ${total} done` : "Nothing asked of them", flag: waiting ? `${waiting} to review` : null, aside: total ? <Bar met={met} total={total} /> : undefined },
    { id: "skills", icon: Sparkles, title: "Skills and gear", detail: profile.skills.length ? list(profile.skills, 3) : "No confirmed skills", flag: profile.skillClaims.length ? `${profile.skillClaims.length} to confirm` : null },
    ...(profile.viewer.owner ? [{ id: "pay" as const, icon: Wallet, title: "Pay", detail: readiness.payoutReady ? "Set up to be paid" : `Needs ${readiness.paymentBlockers[0]?.label.toLowerCase() ?? "pay setup"}` }] : []),
    ...(profile.viewer.manager ? [{ id: "performance" as const, icon: ThumbsUp, title: "How it’s going", detail: "Visits, quality and coaching" }] : []),
    { id: "activity", icon: HistoryIcon, title: "History", detail: crews.length ? `On ${list(crews, 2)}` : "Everything on file" },
  ];
}

export function PersonOverview({ profile, compact = false, onSection }: { profile: Profile; /** Beside the directory, where the room is a phone's. */ compact?: boolean; onSection: (section: SectionId) => void }) {
  const [details, setDetails] = useState(false);
  const areas = profile.areas.serviceAreas;
  return (
    <div className="grid gap-4">
      <Hero profile={profile} compact={compact} onSection={onSection} />
      <FixFirst profile={profile} onSection={onSection} />
      <Doors label={`${profile.name}’s record`} className={compact ? "" : "@2xl/main:grid-cols-2"}>
        {waysIn(profile).map((way) => (
          <Door key={way.id} icon={way.icon} title={way.title} detail={way.detail} flag={way.flag} aside={way.aside} {...(compact ? { onPress: () => onSection(way.id) } : { href: profilePath(profile.cleanerId, way.id) })} />
        ))}
      </Doors>
      <Door icon={User} title="All details" detail={`Contact, ${areas.length ? plural(areas.length, "area") : "no areas set"}, quality and who handles what`} expanded={details} onPress={() => setDetails(!details)} />
      {details ? (
        <div className="@container grid gap-4">
          <ProfileActions profile={profile} />
          <WhoHandles status={profile.status} hired={profile.hiredFrom !== null} />
          <DetailsCards profile={profile} />
        </div>
      ) : null}
    </div>
  );
}

/** Behind a door: the way back to the person, the part's name, and the part as it always was. */
export function PersonSection({ profile, section, onBack }: { profile: Profile; section: SectionId; onBack: (() => void) | string }) {
  const title = waysIn(profile).find((way) => way.id === section)?.title ?? SECTIONS.find((row) => row.id === section)?.label ?? "";
  const look = "inline-flex min-h-9 w-fit items-center gap-2 rounded-lg text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500";
  const back = (
    <>
      <ArrowLeft className="size-4" aria-hidden />
      <Avatar name={profile.name} initials={profile.initials} photoUrl={profile.photoUrl} size="xs" />
      {profile.name}
    </>
  );
  return (
    <div className="grid gap-4">
      <div>
        {typeof onBack === "string" ? (
          <Link href={onBack} className={look}>
            {back}
          </Link>
        ) : (
          <button type="button" onClick={onBack} className={look}>
            {back}
          </button>
        )}
        <h1 className={cn(BIG, "mt-1.5")}>{title}</h1>
      </div>
      <SectionBody section={section} profile={profile} />
    </div>
  );
}

/**
 * This workspace holds the record; each next step has one owner. Recruiter prepares a new cleaner, Dispatch
 * coordinates the visits they can take, and Finance keeps their pay. The links say who, without copies.
 */
function WhoHandles({ status, hired }: { status: string; hired: boolean }) {
  const { role } = useCompany();
  const next =
    status === "onboarding"
      ? hired
        ? "Recruiter is handling their onboarding. They're offered no work until an Owner approves their readiness."
        : "They're onboarding. They're offered no work until a person makes the engagement active."
      : status === "ready"
        ? "Dispatch considers them for visits that match their availability, skills and service area, and checks each visit."
        : "They're not offered new work while their engagement is not active.";
  const link = "inline-flex min-h-9 items-center text-sm font-medium text-brand-300 underline-offset-4 hover:underline";
  return (
    <div className="rounded-[1.35rem] bg-muted/60 px-4 py-3">
      <p className="text-sm text-strong">{next}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {hired ? (
          <Link href="/app/agents/recruiter/applicants?view=onboarding" className={link}>
            View onboarding in Recruiter
          </Link>
        ) : null}
        <Link href="/app/agents/dispatch" className={link}>
          View assignments in Dispatch
        </Link>
        {role === "owner" || role === "manager" ? (
          <Link href="/app/finance?tab=team-pay" className={link}>
            View earnings in Revenue
          </Link>
        ) : null}
      </div>
    </div>
  );
}
