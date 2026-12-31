/**
 * One visit, for the office: the same record as the web's Live Jobs drawer (api.fieldOps.visit): coverage, crew, the
 * checklist and photos the cleaner sent, reports, and the review's actual state. The Owner can offer it to an eligible
 * cleaner here (api.dispatch.candidates, then api.assignments.offer), with the pay Dispatch works out. Every check
 * runs on the server again when the offer is sent.
 */
import { useMutation, useQuery } from "convex/react";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { Alert, View } from "react-native";

import { Avatar, Button, Card, Detail, Divider, Empty, Heading, Notice, PageHeader, Pill, Row, Screen, Skeleton, T } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { api, type Id } from "../../../lib/convex";
import { longDay, money, relative, time, timeRange } from "../../../lib/format";
import { useMinute, useOffice } from "../../../lib/session";
import { radius, space, useTheme } from "../../../lib/theme";
import { ASSIGNMENT_WORDS, EXECUTION_WORDS, QUALITY_WORDS, words } from "../../../lib/visitWords";

export { RouteError as ErrorBoundary } from "../../../components/RouteError";

const PHOTO_KINDS = [
  ["before", "Before"],
  ["after", "After"],
  ["item", "Checklist"],
  ["issue", "Issues"],
] as const;

export default function JobDetail() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const office = useOffice();
  const theme = useTheme();
  const now = useMinute();
  const companyId = office.companyId as Id<"companies">;
  const id = jobId as Id<"jobs">;
  const drawer = useQuery(api.fieldOps.visit, { companyId, jobId: id });
  const open = drawer && drawer.row.field.dims.assignment !== "accepted" && drawer.row.status !== "cancelled" && drawer.row.status === "scheduled";
  const candidates = useQuery(api.dispatch.candidates, open ? { companyId, jobId: id } : "skip");
  const offer = useMutation(api.assignments.offer);
  const release = useMutation(api.assignments.release);
  const { busy, error, run } = useRun();
  const tz = office.timezone;

  if (drawer === undefined) {
    return (
      <Screen edges={[]}>
        <Skeleton lines={4} />
      </Screen>
    );
  }
  const row = drawer.row;
  const [assignment, aTone] = words(ASSIGNMENT_WORDS, row.field.dims.assignment);
  const [execution, eTone] = words(EXECUTION_WORDS, row.field.dims.execution);
  const [quality, qTone] = words(QUALITY_WORDS, drawer.quality.state.state);

  const sendOffer = (cleanerId: Id<"cleaners">, name: string, payCents: number) => {
    const minutes = candidates?.settings.offerWindowMinutes ?? 60;
    Alert.alert(`Offer to ${name}?`, `${money(payCents)} for this visit. They have ${minutes} minutes to answer in Selestial.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Send offer",
        onPress: () => void run(`offer:${cleanerId}`, () => offer({ companyId, jobId: id, cleanerId, payCents, respondBy: Date.now() + minutes * 60_000 })),
      },
    ]);
  };

  const withdraw = (assignmentId: Id<"assignments">, name: string) =>
    Alert.alert(`Withdraw ${name}'s offer?`, "Dispatch looks for someone else.", [
      { text: "Keep it", style: "cancel" },
      { text: "Withdraw", style: "destructive", onPress: () => void run(`release:${assignmentId}`, () => release({ companyId, assignmentId, reason: "Withdrawn from the mobile app." })) },
    ]);

  return (
    <Screen edges={[]}>
      <View style={{ gap: space.sm }}>
        <PageHeader title={drawer.visit.customer ?? "Customer"} lead={row.serviceType} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {row.status === "cancelled" ? <Pill label="Cancelled" /> : <Pill label={assignment} tone={aTone} />}
          <Pill label={execution} tone={eTone} />
          <Pill label={quality} tone={qTone} />
        </View>
      </View>
      <Card>
        <Detail icon="time-outline">{`${longDay(row.startsAt, tz)} · ${timeRange(row.startsAt, row.endsAt, tz)}`}</Detail>
        {drawer.visit.address ? <Detail icon="location-outline">{[drawer.visit.address.label, drawer.visit.address.line1, drawer.visit.address.city].filter(Boolean).join(", ")}</Detail> : null}
      </Card>
      {error ? <Notice tone="danger" title={error} /> : null}
      {row.field.attention.map((a) => (
        <Notice key={a.code} tone="warning" title={a.words} />
      ))}

      <Heading>Crew</Heading>
      <Card list={row.crew.length + row.offers.length > 0}>
        {row.crew.length === 0 && row.offers.length === 0 ? <T muted>No one is on this visit yet.</T> : null}
        {row.crew.map((c) => (
          <Row key={c.assignmentId} leading={<Avatar name={c.name} size={32} />} title={c.name} subtitle={c.completion ? `Submitted ${time(c.completion.submittedAt, tz)}${c.completion.incomplete ? " · incomplete" : ""}` : c.checkedInAt ? `Checked in ${time(c.checkedInAt, tz)}` : "Accepted"} meta={c.payCents !== null ? money(c.payCents) : null} />
        ))}
        {row.offers.map((o) => (
          <Row
            key={o.assignmentId}
            leading={<Avatar name={o.name} size={32} />}
            title={o.name}
            subtitle={`Offer out · answer by ${time(o.respondBy, tz)}${o.text ? ` · text ${o.text.status}` : ""}`}
            right={office.role !== "office" ? <Button title="Withdraw" variant="ghost" compact busy={busy === `release:${o.assignmentId}`} onPress={() => withdraw(o.assignmentId, o.name)} /> : undefined}
          />
        ))}
      </Card>

      {open ? (
        <>
          <Heading>Offer through Dispatch</Heading>
          {candidates === undefined ? (
            <Skeleton lines={1} />
          ) : candidates.candidates.length === 0 ? (
            <Card>
              <Empty icon="people-outline" title="No eligible cleaner right now" body={candidates.excluded.slice(0, 3).map((e) => `${e.name}: ${e.reason}`).join("\n") || "Dispatch keeps looking."} />
            </Card>
          ) : (
            <Card list>
              {candidates.withPerson ? (
                <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                  <T variant="support" muted>
                    You&apos;re handling this visit; Dispatch is leaving it to you.
                  </T>
                </View>
              ) : null}
              {candidates.candidates.slice(0, 6).map((c) => (
                <Row
                  key={c.cleanerId}
                  leading={<Avatar name={c.name} size={32} />}
                  title={`${c.rank}. ${c.name}`}
                  subtitle={c.reasons.slice(0, 2).join(" · ")}
                  right={c.pay ? <Button title={`Offer ${money(c.pay.payCents)}`} compact busy={busy === `offer:${c.cleanerId}`} onPress={() => sendOffer(c.cleanerId, c.name, c.pay!.payCents)} /> : undefined}
                />
              ))}
              {office.role !== "owner" ? (
                <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                  <T variant="support" muted>
                    Pay is the Owner&apos;s to see, so the Owner sends offers from here. Dispatch can still offer on its own if it&apos;s allowed to.
                  </T>
                </View>
              ) : null}
            </Card>
          )}
        </>
      ) : null}

      <Heading action={drawer.progress.checklist.length ? <Pill label={`${drawer.progress.checklist.filter((i) => i.state !== "pending").length} of ${drawer.progress.checklist.length}`} /> : undefined}>Checklist</Heading>
      <Card list={drawer.progress.checklist.length > 0}>
        {drawer.progress.checklist.length === 0 ? <T muted>No checklist on this visit.</T> : null}
        {drawer.progress.checklist.map((item) => (
          <Row key={item.id} icon={item.state === "done" ? "checkmark-circle" : item.state === "skipped" ? "remove-circle-outline" : "ellipse-outline"} iconTone={item.state === "done" ? "success" : item.state === "skipped" ? "warning" : "neutral"} title={item.label} subtitle={[item.section, item.state === "skipped" ? `Skipped: ${item.skipReason}` : null, item.by ? `${item.by}${item.at ? ` · ${time(item.at, tz)}` : ""}` : null].filter(Boolean).join(" · ") || null} />
        ))}
      </Card>

      <Heading>Photos</Heading>
      <Card>
        {drawer.progress.photos.length === 0 ? <T muted>No photos yet.</T> : null}
        {PHOTO_KINDS.map(([kind, label]) => {
          const photos = drawer.progress.photos.filter((p) => p.kind === kind);
          if (!photos.length) return null;
          return (
            <View key={kind} style={{ gap: space.sm }}>
              <T variant="supportStrong" muted>
                {label} · {photos.length}
              </T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                {photos.map((p) =>
                  p.url ? (
                    <Image key={p.id} source={{ uri: p.url }} style={{ width: 96, height: 96, borderRadius: radius.row, backgroundColor: theme.color.surfaceSecondary }} contentFit="cover" accessibilityLabel={`${label} photo by ${p.by}, ${relative(p.uploadedAt, now)}`} />
                  ) : (
                    <View key={p.id} style={{ width: 96, height: 96, borderRadius: radius.row, backgroundColor: theme.color.surfaceSecondary, alignItems: "center", justifyContent: "center" }}>
                      <T variant="support" muted>
                        Checking
                      </T>
                    </View>
                  ),
                )}
              </View>
            </View>
          );
        })}
      </Card>

      {drawer.progress.reports.length ? (
        <>
          <Heading>Reports</Heading>
          <Card list>
            {drawer.progress.reports.map((r) => (
              <Row key={r.id} icon={r.urgency === "urgent" ? "alert-circle" : "document-text-outline"} iconTone={r.urgency === "urgent" ? "danger" : "neutral"} title={r.label} subtitle={`${r.text}\n${r.by} · ${r.statusWords}`} meta={relative(r.at, now)} />
            ))}
          </Card>
        </>
      ) : null}

      <Heading>Review</Heading>
      <Card>
        <Row icon="shield-checkmark-outline" iconTone={qTone} title={quality} subtitle={drawer.quality.state.why ?? drawer.quality.review?.summary ?? (drawer.quality.paused ? "Quality is paused." : null)} />
        {drawer.quality.review ? (
          <>
            <Divider />
            <T variant="support" muted>
              Round {drawer.quality.review.round} · {drawer.quality.review.status}
              {drawer.quality.review.decided ? ` · decided: ${drawer.quality.review.decided.outcome}` : ""}
            </T>
          </>
        ) : null}
        {drawer.quality.requests.map((q) => (
          <T key={q.id} variant="support" muted>
            Request to {q.recipient}: {q.purpose.replace(/_/g, " ")} · {q.status}
          </T>
        ))}
      </Card>
    </Screen>
  );
}
