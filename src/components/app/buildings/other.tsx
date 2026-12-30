"use client";

import { Day } from "@/components/app/clients/look";
import { few, firstName, hours, needsPerson, night, clock, upper, type WeekShift } from "@/lib/app/building-words";

import { fillHref, partHref, type Place } from "./doors";
import { Agent, Crew, Row, type Seat } from "./look";

/** Another shift at the same building, in one line: who was asked, who is picked, or that it is covered. It opens that shift. */
export function OtherShift({ shift, place, timezone, now, mayDecide, className }: { shift: Pick<WeekShift, "state" | "startsAt" | "endsAt" | "open" | "offersOut" | "until"> & { jobId: string; picks: readonly { name: string | null }[]; people: readonly Seat[] }; place: Place; timezone: string; now: number; mayDecide: boolean; className?: string }) {
  const when = night(shift.startsAt, now, timezone);
  const asked = shift.people.filter((row) => row.stage === "offered").map((row) => firstName(row.name));
  const href = shift.open > 0 ? fillHref(place, shift.jobId) : partHref(place, "shifts");
  if (shift.state === "waiting") return <Row href={href} className={className} picture={<Agent tone="wait" className="size-10" />} title={`Asked ${few(asked)} for ${when}`} detail={shift.until ? `${asked.length === 1 ? `${asked[0]} has` : "They have"} until ${clock(shift.until, timezone)}` : hours(shift, timezone)} />;
  if (needsPerson(shift.state)) {
    const pick = shift.picks[0]?.name;
    return <Row href={href} className={className} picture={<Agent tone={mayDecide ? "you" : "wait"} className="size-10" />} title={pick ? `${firstName(pick)} for ${when}` : `${upper(when)} needs someone`} detail={mayDecide ? "Needs your yes" : "With an Owner or Manager"} />;
  }
  if (shift.state === "looking") return <Row href={href} className={className} picture={<Agent tone="wait" className="size-10" />} title={`Dispatch is filling ${when}`} detail={hours(shift, timezone)} />;
  const say = shift.state === "covered" ? "Covered" : shift.state === "under_way" ? "The crew is in" : shift.state === "done" ? "Finished" : "Not asked for yet";
  return <Row href={href} className={className} picture={<Day at={shift.startsAt} timezone={timezone} />} title={say} detail={hours(shift, timezone)} right={<Crew people={shift.people} open={shift.state === "later" ? 0 : shift.open} offersOut={shift.offersOut} />} />;
}
