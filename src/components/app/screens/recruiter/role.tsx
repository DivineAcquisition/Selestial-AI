"use client";

/**
 * One role: the poster people apply from, and the four things that decide who gets in, each a press away with what it says now.
 * What it requires (role-screening.tsx), how it hires (role-path.tsx) and its agreement, signed ahead (role-agreement.tsx) are
 * pages of their own under it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { MoreMenu } from "@/components/app/agent-operations/layout";
import { Answer, Choice, WHITE } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { LoadProblem } from "@/components/app/load-problem";
import { BroomIcon, CalendarIcon, CircleDollarSign, ClipboardList, Link2, ListChecks, MapPin, PauseCircleIcon, Play, SignatureIcon, Split, Users, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { copiedLabel, copyText } from "@/lib/app/clipboard";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { slugify } from "../../../../../convex/lib/booking/settings";
import { filterHref } from "../../../../../convex/lib/recruiter/match/link";
import { useFound } from "./finder";
import { PayApproval, type Need } from "./hiring-needs";
import { Box, Faces } from "./pieces";
import { RoleAgreement } from "./role-agreement";
import { RolePath, WAYS } from "./role-path";
import { RoleScreening } from "./role-screening";

export type RoleSection = "screening" | "path" | "agreement";
const SETUP = "/app/agents/recruiter/playbook";
export const roleHref = (id: string, section?: RoleSection) => `${SETUP}?role=${id}${section ? `&section=${section}` : ""}#roles`;

const STATUS: Record<Need["status"], string> = { open: "Open", paused: "Paused: nobody new can apply", draft: "Not published yet", closed: "Closed" };
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function RolePage({ need, section }: { need: Need; section: RoleSection | null }) {
  const id = need._id as Id<"hiringNeeds">;
  const { timezone } = useCompany();
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5" data-testid="role-page">
      {section === "screening" ? (
        <RoleScreening key={id} needId={id} title={need.title} back={{ href: roleHref(id), label: need.title }} />
      ) : section === "path" ? (
        <RolePath key={id} needId={id} title={need.title} back={{ href: roleHref(id), label: need.title }} />
      ) : section === "agreement" ? (
        <>
          <Answer over={need.title} title="Its agreement, signed ahead." back={{ href: roleHref(id), label: need.title }} />
          <RoleAgreement needId={id} timezone={timezone} />
        </>
      ) : (
        <Poster need={need} />
      )}
    </div>
  );
}

const Fact = ({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) => (
  <li className="flex items-start gap-3 text-base leading-snug font-medium text-strong">
    <Icon className="mt-px size-5 shrink-0 text-brand-300" aria-hidden />
    <span className="min-w-0">{children}</span>
  </li>
);

/**
 * A role made public before the company has a web address has no page to show. The address is asked for here, where the page was
 * asked for: until December 31, 2026 the menu item said nothing, and a new Owner was left without a page or a reason.
 */
function WebAddress() {
  const { companyId, name } = useCompany();
  const setHandle = useMutation(api.recruiterOnboarding.setHandle);
  const { busy, error, run } = useRun();
  const [handle, setValue] = useState(() => slugify(name));
  return (
    <form
      aria-label="Your web address"
      className="mt-auto grid gap-3 pt-7"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => setHandle({ companyId, handle }));
      }}
    >
      <Field label="Your company’s web address" hint={`People apply at …/apply/${handle.trim().toLowerCase() || "your-company"}. Your booking pages use it too.`}>
        <TextInput value={handle} onChange={(event) => setValue(event.target.value)} maxLength={40} autoCapitalize="none" spellCheck={false} required />
      </Field>
      <Button type="submit" size="lg" loading={busy} disabled={handle.trim().length < 3}>
        Use this address
      </Button>
      <FormError message={error} />
    </form>
  );
}

function Poster({ need }: { need: Need }) {
  const { companyId, role } = useCompany();
  const id = need._id as Id<"hiringNeeds">;
  const owner = role === "owner";
  const path = useQuery(api.hiringPath.forRole, { companyId, needId: id });
  const rules = useQuery(api.screeningRules.forRole, { companyId, needId: id });
  const agreement = useQuery(api.hiringAgreement.forRole, { companyId, needId: id });
  const forms = useQuery(api.applicationForms.overview, { companyId });
  const setStatus = useMutation(api.hiringNeeds.setStatus);
  const setPublic = useMutation(api.hiringNeeds.setPublicApply);
  const open = useMutation(api.recruiterSetup.open);
  const router = useRouter();
  const { busy, error, run } = useRun();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  if (!path || !rules || !agreement || !forms) return <Skeleton className="h-[32rem] rounded-3xl" />;

  const listed = forms.roles.find((row) => row.id === need._id);
  const form = forms.forms.find((row) => row.id === listed?.formId) ?? forms.forms.find((row) => row.isDefault) ?? null;
  const url = listed?.publicApply ? listed.url : null;
  const seats = path.openings;
  const offered = rules.companyOn || rules.available;
  const required = rules.rubric?.draft.rules.filter((rule) => rule.use === "required").length ?? 0;
  const preferred = rules.rubric?.draft.rules.filter((rule) => rule.use === "preferred").length ?? 0;
  const waiting = Boolean(rules.rubric && (rules.rubric.differs || rules.rubric.publishedVersion === null));
  const canSign = agreement.available && agreement.asked && !agreement.standing;
  const pay = need.compensation?.pay ?? null;
  const change = (status: Need["status"]) => void run(() => setStatus({ companyId, needId: id, status }));
  // One thing is outlined: the first that keeps the role from working by itself.
  const next = !pay && owner ? "pay" : need.status === "draft" ? "publish" : waiting ? "rules" : path.policy?.problem ? "path" : canSign && agreement.canApprove ? "agreement" : null;
  return (
    <>
      <Answer
        over="Role"
        title={need.status === "closed" ? "This role is closed." : seats.left === 0 ? "Every opening is taken." : `${plural(seats.left, "opening")} left.`}
        back={{ href: `${SETUP}#roles`, label: "All roles" }}
        actions={
          owner ? (
            <>
              {need.status === "open" ? (
                <Button variant="outline" size="lg" loading={busy} onClick={() => change("paused")}>
                  <PauseCircleIcon aria-hidden /> <span className="@max-lg/main:sr-only">Pause the role</span>
                </Button>
              ) : need.status !== "closed" ? (
                <Button variant="primary" size="lg" loading={busy} disabled={!pay} onClick={() => change("open")}>
                  <Play aria-hidden /> {need.status === "draft" ? "Open it" : "Open it again"}
                </Button>
              ) : null}
              <MoreMenu
                name={need.title}
                items={[
                  ...(need.status !== "closed" ? [{ label: "Edit with Recruiter", hint: "The work, the place, the hours and the questions.", onSelect: () => void run(async () => { await open({ companyId, needId: id }); router.push("/app/agents/recruiter/setup"); }) }] : []),
                  { label: listed?.publicApply ? "Take down its public page" : "Give it a public page", hint: listed?.publicApply ? "Only people you send the link to can apply." : "Anyone with the link can apply while it is open.", onSelect: () => void run(() => setPublic({ companyId, needId: id, publicApply: !listed?.publicApply })) },
                  need.status === "closed" ? { label: "Open it again", onSelect: () => change("open") } : { label: "Close the role", hint: "Nobody new can apply. People already in stay where they are.", onSelect: () => change("closed") },
                ]}
                tools={[]}
              />
            </>
          ) : undefined
        }
      />
      <FormError message={error} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 @4xl/main:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]">
        <section aria-label="What people see" className="flex min-w-0 flex-col rounded-2xl bg-white p-6 shadow-[0_0_0_1px_rgb(33_26_53/.08),0_24px_40px_-30px_rgb(33_26_53/.45)] @2xl/main:p-8 dark:bg-[#1c1829] dark:shadow-[0_0_0_1px_rgb(255_255_255/.1)]">
          <p className="text-sm font-medium text-muted-foreground">{need.status === "open" ? (url ? "Open to anyone with the link" : listed?.publicApply ? "Public once your company has a web address" : "Open to people you send it to") : STATUS[need.status]}</p>
          <h2 className="mt-3 text-2xl leading-tight font-semibold tracking-[-0.04em] text-balance text-strong @2xl/main:text-[1.8rem]">{need.title}</h2>
          {pay ? (
            <>
              <p className="mt-3 text-[3rem] leading-none font-semibold tracking-[-0.055em] text-brand-300 @2xl/main:text-[3.75rem]">{pay.kind === "hourly" ? money(pay.hourlyCents) : `${pay.shareBps / 100}%`}</p>
              <p className="mt-2.5 text-[0.95rem] text-muted-foreground">{pay.kind === "hourly" ? "an hour" : "of every job"}. They see it in the offer</p>
            </>
          ) : (
            <p className="mt-3 text-[0.95rem] text-muted-foreground">No pay approved yet, so nobody can be offered it.</p>
          )}
          <ul className="mt-5 grid gap-3 border-t border-strong/8 pt-5">
            <Fact icon={CalendarIcon}>{need.requiredAvailability}</Fact>
            <Fact icon={MapPin}>{need.location}</Fact>
            <Fact icon={BroomIcon}>{need.responsibilities}</Fact>
            <Fact icon={Users}>
              {plural(seats.openings, "opening")}
              {seats.openings - seats.left > 0 ? `, ${seats.openings - seats.left} spoken for` : ""}
            </Fact>
          </ul>
          {url ? (
            <div className="mt-auto grid grid-cols-2 gap-2.5 pt-7">
              <Button
                variant="secondary"
                size="lg"
                className="px-2"
                onClick={async () => {
                  setCopied((await copyText(url)) ? "copied" : "failed");
                  window.setTimeout(() => setCopied("idle"), 2000);
                }}
              >
                <Link2 aria-hidden /> <span aria-live="polite">{copiedLabel(copied, "Copy the link")}</span>
              </Button>
              <Button variant="outline" size="lg" className="px-2" render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
                See the page
              </Button>
            </div>
          ) : listed?.publicApply && owner ? (
            <WebAddress />
          ) : null}
        </section>

        <div className="flex min-w-0 flex-col gap-3">
          {!pay && owner ? <Box trace over="First"><PayApproval need={need} /></Box> : null}
          {agreement.standing || (agreement.available && agreement.asked) ? (
            <Choice
              icon={SignatureIcon}
              trace={next === "agreement"}
              title={agreement.standing ? (agreement.standing.problem ? "Its agreement needs you" : "Its agreement is signed ahead") : "Sign its agreement ahead"}
              detail={agreement.standing ? (agreement.standing.problem ? agreement.standing.problem.words : `By ${agreement.standing.signer}. Your signature follows theirs`) : "Then nobody waits for your signature"}
              href={roleHref(id, "agreement")}
              className="min-h-19 rounded-3xl"
            />
          ) : null}
          {offered ? (
            <Choice
              icon={ListChecks}
              trace={next === "rules"}
              title={rules.rubric ? (required ? `Requires ${plural(required, "thing")}` : "Requires nothing yet") : "Say what it requires"}
              detail={waiting ? "A draft waits for your approval" : rules.rubric ? (rules.rubric.on ? (preferred ? `And prefers ${preferred} more, for points` : "Nothing is preferred, so there are no points") : "Turned off for this role") : "Then Recruiter checks everyone against it"}
              href={roleHref(id, "screening")}
              className="min-h-19 rounded-3xl"
            />
          ) : null}
          {offered ? (
            <Choice
              icon={Split}
              trace={next === "path"}
              title={WAYS[path.path].title}
              detail={path.policy ? (path.policy.status === "paused" ? "Paused. Nothing new is offered" : path.policy.problem ? path.policy.problem.words : `${WAYS[path.path].detail} Up to ${plural(path.policy.seats, "person", "people")}`) : "Then you offer. Change it here"}
              href={roleHref(id, "path")}
              className="min-h-19 rounded-3xl"
            />
          ) : null}
          <Choice icon={ClipboardList} title={form ? `Asks ${plural(form.questions, "question")}` : "Its application"} detail={form ? `${form.name}${form.display === "one_at_a_time" ? ", one question at a time" : ""}` : "The questions people answer"} href={form ? `/app/agents/recruiter/forms/${form.id}` : "/app/agents/recruiter/forms"} className="min-h-19 rounded-3xl" />
          {pay && owner ? (
            <details className={cn("rounded-3xl px-4 py-3 text-sm", WHITE)}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3.5 font-semibold text-strong">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-500/[.07] text-brand-300 dark:bg-brand-500/20"><CircleDollarSign className="size-5" /></span>
                Change its pay
              </summary>
              <div className="pt-3"><PayApproval need={need} /></div>
            </details>
          ) : null}
          <Applied needId={id} need={need} searchable={rules.companyOn} />
        </div>
      </div>
    </>
  );
}

function Applied({ needId, need, searchable }: { needId: Id<"hiringNeeds">; need: Need; searchable: boolean }) {
  const href = searchable ? filterHref({ needId, open: true }) : "/app/agents/recruiter/applicants";
  return (
    <div className={cn("mt-auto flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl px-4 py-4", WHITE)}>
      {searchable ? <Recent needId={needId} /> : null}
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{need.applications === 0 ? "Nobody has applied yet" : `${need.applications.toLocaleString("en-US")} ${need.applications === 1 ? "has" : "have"} applied`}</p>
        {need.applications ? <p className="mt-0.5 text-sm text-muted-foreground">{plural(need.active, "is open", "are open")}</p> : null}
      </div>
      {need.applications ? (
        <Button variant="outline" size="lg" render={<Link href={href} />}>
          See everyone
        </Button>
      ) : null}
    </div>
  );
}

function Recent({ needId }: { needId: Id<"hiringNeeds"> }) {
  const found = useFound({ needId, open: true }, "newest", 3);
  if (found.failed) return <LoadProblem title="The newest applicants didn’t load." className="basis-full">Nobody was lost. Try again.</LoadProblem>;
  return <Faces names={found.rows.map((row) => row.name).filter((name): name is string => Boolean(name))} />;
}
