"use client";

/** The order Dispatch asks in at this building: the regulars, then the backups, then anyone who fits. */
import { useState } from "react";

import { Who } from "@/components/app/agreements/look";
import { Box, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { CalendarIcon, ChevronRight, ShieldIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { few, firstName } from "@/lib/app/building-words";
import { recordHref } from "@/lib/app/record-link";
import { cn } from "@/lib/utils";

import { Agent, AgentLine, Row } from "./look";
import { ChangeCrew, EditGettingIn } from "./panels";
import { Go, PartPage, type Site, type View } from "./site";

type Team = View["teams"][number];
const step = "flex items-center gap-4 @2xl/main:grid @2xl/main:justify-items-center @2xl/main:text-center";

function Order({ team }: { team: Team | undefined }) {
  const groups = [
    { key: "regular", when: "First", kind: "Regulars", people: team?.regular ?? [] },
    { key: "backup", when: "Then", kind: "Backups", people: team?.backup ?? [] },
  ];
  return (
    <ol aria-label="The order Dispatch asks in" className="grid gap-6 @2xl/main:grid-cols-[1fr_auto_1fr_auto_1fr] @2xl/main:items-center">
      {groups.map(({ key, when, kind, people }) => (
        <li key={key} className="contents">
          <div className={step}>
            <span aria-hidden className="flex w-28 shrink-0 justify-center">
              {people.length ? people.slice(0, 3).map((row, i) => <Who key={row.id} name={row.name} className={cn("size-15 text-lg ring-4 ring-white dark:ring-[#1d1a2a]", i > 0 && "-ml-3", row.problem && "opacity-45")} />) : <span className="size-15 rounded-full border-2 border-dashed border-[#c3b0fb]" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-muted-foreground">{when}</span>
              <span className="block font-semibold tracking-[-0.02em] text-strong">{kind}</span>
              <span className="block text-sm text-muted-foreground">{people.length ? few(people.map((row) => firstName(row.name))) : "Nobody yet"}</span>
            </span>
          </div>
          <ChevronRight aria-hidden className="hidden size-5 text-brand-300 @2xl/main:block" />
        </li>
      ))}
      <li className={step}>
        <span aria-hidden className="flex w-28 shrink-0 justify-center">
          <Agent className="size-15" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm text-muted-foreground">Then</span>
          <span className="block font-semibold tracking-[-0.02em] text-strong">Anyone who fits</span>
          <span className="block text-sm text-muted-foreground">Ready, skilled and free</span>
        </span>
      </li>
    </ol>
  );
}

export function CrewPage({ site }: { site: Site }) {
  const { view, mayDecide } = site;
  const { supervisor } = useCompany();
  const [open, setOpen] = useState<"crew" | "own" | "skills" | null>(null);
  const main = view.teams.find((row) => row.planId === null) ?? (view.teams.length === 1 ? view.teams[0] : undefined);
  const own = view.teams.filter((row) => row !== main);
  const first = main?.regular.map((row) => firstName(row.name)) ?? [];
  const skipped = view.teams.flatMap((team) => [...team.regular, ...team.backup]).filter((row, at, list) => row.problem && list.findIndex((item) => item.id === row.id) === at);
  const label = (team: Team) => view.plans.find((plan) => plan.id === team.planId)?.label ?? "A schedule that ended";
  const canChange = mayDecide && Boolean(view.options);
  return (
    <PartPage site={site} at="crew" title={first.length ? `Dispatch asks ${few(first)} first.` : "No regular crew yet."} actions={canChange ? <Button size="lg" variant="outline" onClick={() => setOpen("crew")}>{view.teams.length ? "Change the crew" : "Choose a crew"}</Button> : undefined} tell={{ chips: ["Who works here most?", "Who could be a backup here?"] }}>
      <Box trace label="The order Dispatch asks in" className="grid gap-7 @3xl/main:p-8">
        <AgentLine title={own.length ? "The order it asks in, for every other shift here" : "The order it asks in, for every shift here"} tone="clear" as="h2" />
        <Order team={main} />
      </Box>
      {own.map((team) => (
        <Box key={team.planId ?? "site"} label={label(team)} className="grid gap-6">
          <AgentLine title={label(team)} state="Its own crew" tone="clear" as="h2" />
          <Order team={team} />
        </Box>
      ))}
      {skipped.map((row) => (
        <Row key={row.id} picture={<Who name={row.name} className="size-10" />} title={`${firstName(row.name)} is skipped for now`} detail={row.problem} right={supervisor ? undefined : <Go href={recordHref("cleaner", row.id)} variant="ghost">Open {firstName(row.name)}</Go>} />
      ))}
      <Row
        icon={ShieldIcon}
        title={view.requiredSkills.length ? `Everyone here needs ${few(view.requiredSkills)}` : "No special skill needed here"}
        detail="Checked when a shift is offered, and again when they say yes."
        right={
          view.canEditDetails ? (
            <Button variant="ghost" className="pointer-coarse:h-11" aria-label="Change the skills needed here" onClick={() => setOpen("skills")}>
              Change
            </Button>
          ) : undefined
        }
      />
      {canChange && view.plans.length > 1 ? <Row icon={CalendarIcon} title="Give one schedule its own crew" detail="Every other shift here keeps the crew above." onPress={() => setOpen("own")} /> : null}
      {!canChange ? <Small className="px-1">An Owner or Manager changes the crew.</Small> : null}
      <ChangeCrew key={open === "own" ? "own" : "crew"} open={open === "crew" || open === "own"} own={open === "own"} site={site} onClose={() => setOpen(null)} />
      <EditGettingIn open={open === "skills"} site={site} onClose={() => setOpen(null)} />
    </PartPage>
  );
}
