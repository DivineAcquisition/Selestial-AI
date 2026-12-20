/** Pieces shared by the cleaner's tabs. Display only: every state comes from the server. */
import { router } from "expo-router";

import type { Tone } from "./ui";
import { Pill, Row } from "./ui";

export type VisitSummary = {
  assignmentId: string;
  serviceType: string;
  when: string;
  customerFirstName: string | null;
  street: string | null;
  city: string | null;
  state: "active" | "submitted" | "ended" | "expired" | "job_cancelled" | "closed";
  checkedIn: boolean;
  submitted: boolean;
  incomplete: boolean;
  returned: string | null;
};

const STATE_WORDS: Record<VisitSummary["state"], [string, Tone]> = {
  active: ["Scheduled", "neutral"],
  submitted: ["Submitted", "success"],
  ended: ["Ended", "neutral"],
  expired: ["Closed", "neutral"],
  job_cancelled: ["Cancelled", "neutral"],
  closed: ["Closed", "neutral"],
};

/** Words for where a visit stands, from what the server reports. */
export function visitStatus(v: VisitSummary): [string, Tone] {
  if (v.returned) return ["Sent back to you", "warning"];
  if (v.submitted) return v.incomplete ? ["Submitted incomplete", "warning"] : ["Submitted", "success"];
  if (v.state !== "active") return STATE_WORDS[v.state];
  if (v.checkedIn) return ["In progress", "info"];
  return STATE_WORDS.active;
}

export function VisitRow({ visit }: { visit: VisitSummary }) {
  const [label, tone] = visitStatus(visit);
  const where = [visit.customerFirstName, visit.street, visit.city].filter(Boolean).join(" · ");
  return (
    <Row
      icon={visit.checkedIn && !visit.submitted ? "play-circle-outline" : "calendar-clear-outline"}
      iconTone={visit.checkedIn && !visit.submitted ? "info" : "neutral"}
      title={visit.serviceType}
      subtitle={[visit.when, where || null, visit.returned].filter(Boolean).join("\n")}
      right={<Pill label={label} tone={tone} />}
      accessibilityLabel={`${visit.serviceType}, ${visit.when}, ${label}`}
      onPress={() => router.push(`/cleaner/visit/${visit.assignmentId}`)}
    />
  );
}
