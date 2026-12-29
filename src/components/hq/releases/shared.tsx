"use client";

/** Words and small pieces the Release notes pages share. Nothing here decides anything: the server checks every read and write again. */
import type { FunctionReturnType } from "convex/server";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

import type { api } from "../../../../convex/_generated/api";
import { localParts } from "../../../../convex/lib/availability";
import type { ChangelogEntry } from "../../../../convex/lib/docs/changelog";
import { atLocalMinute, startOfDate } from "../../../../convex/lib/time";
import type { ApprovalMode, EditionKind, EditionStatus } from "../../../../convex/lib/releases/schema";

export type Overview = FunctionReturnType<typeof api.releases.overview>;
export type EditionDetail = NonNullable<FunctionReturnType<typeof api.releases.get>>;

export const KIND_LABEL: Record<EditionKind, string> = { announcement: "Major update", weekly: "Weekly digest", monthly: "Monthly recap" };
/** What an edition is called: a service notice goes to the people a change affects, whether or not they want news. */
export const editionLabel = (row: { kind: EditionKind; reach: "affected" | null }) => (row.reach === "affected" ? "Service notice" : KIND_LABEL[row.kind]);
export const AUDIENCE_LABEL = { product: "People using Selestial", developers: "Developers" } as const;
export const MODE_LABEL: Record<ApprovalMode, string> = { publish_only: "Publish only", send_when_live: "Approve & send when live", schedule: "Approve & schedule" };

const STATUS: Record<EditionStatus, { label: string; tone: "outline" | "warning" | "info" | "success" | "error" | "secondary" }> = {
  draft: { label: "Draft", tone: "outline" },
  needs_review: { label: "Needs review", tone: "warning" },
  approved: { label: "Approved", tone: "info" },
  scheduled: { label: "Scheduled", tone: "info" },
  sending: { label: "Sending", tone: "info" },
  sent: { label: "Sent", tone: "success" },
  paused: { label: "Paused", tone: "warning" },
  canceled: { label: "Canceled", tone: "secondary" },
  failed: { label: "Failed", tone: "error" },
};
export const StatusBadge = ({ status }: { status: EditionStatus }) => <Badge variant={STATUS[status].tone}>{STATUS[status].label}</Badge>;

/** Whether the words are public, said apart from what happened to the email. */
export function publicationWords(publication: EditionDetail["publication"]): { label: string; tone: "success" | "warning" | "outline" } {
  if (publication.state === "live") return { label: "Live on the changelog", tone: "success" };
  if (publication.state === "unreachable") return { label: "Can’t be checked", tone: "warning" };
  if (publication.state === "waiting") return { label: "Not live yet", tone: "warning" };
  return { label: publication.inRelease ? "In this release, not checked yet" : "Not in a release yet", tone: "outline" };
}

/** A moment as the date and time inputs hold it, on HQ's clock whatever the reader's own is. */
export function toInputs(at: number, timezone: string): { date: string; time: string } {
  const { day, minute } = localParts(at, timezone);
  return { date: day, time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` };
}
export function fromInputs(date: string, time: string, timezone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [hours, minutes] = time.split(":").map(Number);
  return atLocalMinute(startOfDate(date, timezone), hours * 60 + minutes, timezone);
}

/** The note as it is written in convex/lib/docs/changelog.ts, for the pull request that publishes it. Public fields only. */
export function entrySource(entry: ChangelogEntry): string {
  const line = (key: string, value: string | undefined) => (value ? [`    ${key}: ${JSON.stringify(value)},`] : []);
  return [
    "  {",
    ...line("id", entry.id),
    ...line("date", entry.date),
    ...line("audience", entry.audience),
    ...line("category", entry.category),
    ...line("area", entry.area),
    ...line("title", entry.title),
    ...line("body", entry.body),
    ...line("who", entry.who),
    ...(entry.steps?.length ? ["    steps: [", ...entry.steps.map((step) => `      ${JSON.stringify(step)},`), "    ],"] : []),
    ...(entry.major ? ["    major: true,"] : []),
    entry.links.length ? `    links: [${entry.links.map((link) => `{ label: ${JSON.stringify(link.label)}, href: ${JSON.stringify(link.href)} }`).join(", ")}],` : "    links: [],",
    "  },",
  ].join("\n");
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { state, copy } = useCopy();
  return (
    <Button type="button" size="xs" variant="outline" className="justify-self-start" onClick={() => void copy(text)}>
      <span role="status">{copiedLabel(state, label)}</span>
    </Button>
  );
}
