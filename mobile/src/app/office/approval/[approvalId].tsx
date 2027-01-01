/**
 * One decision an agent is waiting on: the same words as the web (api.overview.decisions) and the same three answers
 * (api.approvals.decide): approve, change (say what), or skip (with a reason). The server checks who may decide and
 * runs every check again when carrying it out; an Owner-only decision says so here.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Band, Button, Card, Chip, Field, Notice, PageHeader, Pill, Row, Screen, Skeleton, T } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { api, type Id } from "../../../lib/convex";
import { longDay, money, relative, time, timeRange } from "../../../lib/format";
import { useMinute, useOffice } from "../../../lib/session";
import { space } from "../../../lib/theme";

export { RouteError as ErrorBoundary } from "../../../components/RouteError";

type Shown = NonNullable<FunctionReturnType<typeof api.overview.decisions>[number]["shows"]>;

/** The thing itself, as the web shows it: the words that would go out, the price, the visit, the times or the offer. */
function Shows({ item, timezone }: { item: Shown; timezone: string }) {
  switch (item.kind) {
    case "message":
      return (
        <>
          {item.asked ? <Row icon="chatbubble-outline" title={`${item.to} wrote`} subtitle={item.asked} /> : null}
          <Row icon={item.channel === "email" ? "mail-outline" : "chatbox-outline"} iconTone="accent" title={`${item.channel === "email" ? "Email" : "Text"} to ${item.to}`} subtitle={item.subject} />
          <T>{item.body}</T>
        </>
      );
    case "price":
      return <Row icon="pricetag-outline" title={`${item.what} · ${item.who}`} subtitle={`${money(item.totalCents)}${item.per ? ` ${item.per}` : ""}${item.wasCents !== null ? ` · was ${money(item.wasCents)}` : ""}`} />;
    case "visit":
      return <Row icon="calendar-outline" title={`${item.service} · ${item.customer}`} subtitle={[`${longDay(item.startsAt, timezone)}, ${timeRange(item.startsAt, item.endsAt, timezone)}`, item.cleaner, item.payCents !== null ? `Pays ${money(item.payCents)}` : null].filter(Boolean).join("\n")} />;
    case "interview":
      return <Row icon="people-outline" title={`Interview · ${item.who}`} subtitle={item.times.map((at) => `${longDay(at, timezone)}, ${time(at, timezone)}`).join("\n") || null} />;
    case "offer":
      return <Row icon="briefcase-outline" title={`${item.role} · ${item.who}`} subtitle={`${item.pay} · ${item.engagement}`} />;
    case "person":
      return <Row icon="person-outline" title={item.who} subtitle={item.line} />;
  }
}

export default function ApprovalScreen() {
  const { approvalId } = useLocalSearchParams<{ approvalId: string }>();
  const office = useOffice();
  const now = useMinute();
  const companyId = office.companyId as Id<"companies">;
  const id = approvalId as Id<"approvals">;
  const approval = useQuery(api.approvals.get, { companyId, approvalId: id });
  const decisions = useQuery(api.overview.decisions, { companyId, asOf: now });
  const decide = useMutation(api.approvals.decide);
  const [mode, setMode] = useState<"none" | "change" | "skip">("none");
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, run } = useRun();

  if (approval === undefined || decisions === undefined) {
    return (
      <Screen edges={[]}>
        <Skeleton lines={3} />
      </Screen>
    );
  }
  const decision = decisions.find((d) => d.ref.kind === "approval" && d.ref.id === id) ?? null;
  const pending = approval.status === "pending";
  const reasons = decision?.reasons ? (mode === "change" ? decision.reasons.change : decision.reasons.skip) : [];

  const answer = (choice: "approved" | "changed" | "skipped") =>
    run(choice, async () => {
      const result = await decide({ companyId, approvalId: id, decision: choice, reasonCode: choice === "approved" ? undefined : (reason ?? undefined), note: note.trim() || undefined });
      setDone(result.carriedOut ? (result.carriedOut.ok ? `Done. ${result.carriedOut.detail ?? ""}`.trim() : `Recorded, but it couldn't be carried out: ${result.carriedOut.detail ?? "see the web for details."}`) : choice === "approved" ? "Approved." : choice === "changed" ? "Sent back with your change." : "Skipped.");
    });

  return (
    <Screen edges={[]}>
      <View style={{ gap: space.sm }}>
        <PageHeader title={decision?.title ?? approval.summary} eyebrow={decision ? `${decision.agentName} · ${decision.department}` : "Decision"} size="section" />
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <Pill label={pending ? "Waiting for you" : approval.status} tone={pending ? "accent" : "neutral"} />
          {decision && pending ? <Pill label={`Due ${relative(decision.deadline, now)}`} tone={decision.deadline < now ? "danger" : "neutral"} icon="time-outline" /> : null}
        </View>
      </View>
      {done ? <Notice tone="success" title={done} action={<Button title="Back" compact variant="outline" onPress={() => router.back()} />} /> : null}
      {error ? <Notice tone="danger" title={error} /> : null}

      {decision ? (
        <Card tone={pending && decision.deadline < now ? "attention" : undefined}>
          <T>{decision.situation}</T>
          {decision.shows ? <Shows item={decision.shows} timezone={office.timezone} /> : null}
          {decision.recommended ? <Row icon="bulb-outline" iconTone="accent" title="Proposed" subtitle={decision.recommended} /> : null}
          {decision.authorizes ? (
            <Band icon="key-outline">
              <T variant="supportStrong">
                Approving lets it
              </T>
              <T variant="support" muted>
                {decision.authorizes}
              </T>
            </Band>
          ) : null}
          {decision.ifWaiting ? <Row icon="time-outline" title="If nobody decides" subtitle={decision.ifWaiting} /> : null}
          {decision.context.map((c) => (
            <Row key={`${c.label}:${c.value}`} title={c.label} subtitle={c.value} onPress={c.ref?.kind === "job" ? () => router.push(`/office/job/${c.ref!.id}`) : undefined} />
          ))}
        </Card>
      ) : (
        <Card>
          <T>{approval.summary}</T>
          {approval.decidedAt ? (
            <T variant="support" muted>
              Decided {longDay(approval.decidedAt, office.timezone)} at {time(approval.decidedAt, office.timezone)}
            </T>
          ) : null}
        </Card>
      )}

      {pending && !done ? (
        decision && !decision.canDecide ? (
          <Notice title="This one isn't yours to decide" body="The Owner's routing sends it to someone else." />
        ) : (
          <>
            {mode === "none" ? (
              <View style={{ gap: space.sm }}>
                <Button title={decision?.carriesOut ? "Approve and carry out" : "Approve"} icon="checkmark" onPress={() => void answer("approved")} busy={busy === "approved"} />
                <Button title="Change it" variant="outline" onPress={() => setMode("change")} />
                <Button title="Skip" variant="ghost" onPress={() => setMode("skip")} />
              </View>
            ) : (
              <Card>
                <T variant="card">{mode === "change" ? "What should change?" : "Why skip it?"}</T>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                  {reasons.map((r) => (
                    <Chip key={r.code} label={r.label} selected={reason === r.code} onPress={() => setReason(reason === r.code ? null : r.code)} />
                  ))}
                </View>
                <Field label={mode === "change" ? "Your change" : "Note (optional)"} value={note} onChangeText={setNote} multiline />
                <Button title={mode === "change" ? "Send the change" : "Skip it"} onPress={() => void answer(mode === "change" ? "changed" : "skipped")} busy={busy === "changed" || busy === "skipped"} disabled={mode === "change" && !note.trim() && !reason} />
                <Button
                  title="Back"
                  variant="ghost"
                  onPress={() => {
                    setMode("none");
                    setReason(null);
                  }}
                />
              </Card>
            )}
          </>
        )
      ) : null}
    </Screen>
  );
}
