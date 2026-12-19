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

import { Button, Card, Divider, Empty, Heading, Notice, Pill, Row, Screen, Skeleton, T } from "../../../components/ui";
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
      <View style={{ gap: space.xs }}>
        <T variant="title" accessibilityRole="header">
          {drawer.visit.customer ?? "Customer"}
        </T>
        <T muted>
          {row.serviceType} · {longDay(row.startsAt, tz)} · {timeRange(row.startsAt, row.endsAt, tz)}
        </T>
        {drawer.visit.address ? <T muted>{[drawer.visit.address.label, drawer.visit.address.line1, drawer.visit.address.city].filter(Boolean).join(", ")}</T> : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {(row.status === "cancelled") ? <Pill label="Cancelled" /> : <Pill label={assignment} tone={aTone} />}
        <Pill label={execution} tone={eTone} />
        <Pill label={quality} tone={qTone} />
      </View>
      {error ? <Notice tone="danger" title={error} /> : null}
      {row.field.attention.map((a) => (
        <Notice key={a.code} tone="warning" title={a.words} />
      ))}

      <Heading>Crew</Heading>
      <Card>
        {row.crew.length === 0 && row.offers.length === 0 ? <T muted>No one is on this visit yet.</T> : null}
        {row.crew.map((c) => (
          <Row key={c.assignmentId} icon="person-outline" title={c.name} subtitle={c.completion ? `Submitted ${time(c.completion.submittedAt, tz)}${c.completion.incomplete ? " · incomplete" : ""}` : c.checkedInAt ? `Checked in ${time(c.checkedInAt, tz)}` : "Accepted"} meta={c.payCents !== null ? money(c.payCents) : null} />
        ))}
        {row.offers.map((o) => (
          <Row
            key={o.assignmentId}
            icon="hourglass-outline"
            title={`${o.name} · offer out`}
            subtitle={`Answer by ${time(o.respondBy, tz)}${o.text ? ` · text ${o.text.status}` : ""}`}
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
            <Card>
              {candidates.withPerson ? <T variant="meta" muted>You&apos;re handling this visit; Dispatch is leaving it to you.</T> : null}
              {candidates.candidates.slice(0, 6).map((c) => (
                <Row
                  key={c.cleanerId}
                  icon="person-add-outline"
                  title={`${c.rank}. ${c.name}`}
                  subtitle={c.reasons.slice(0, 2).join(" · ")}
                  right={c.pay ? <Button title={`Offer ${money(c.pay.payCents)}`} compact busy={busy === `offer:${c.cleanerId}`} onPress={() => sendOffer(c.cleanerId, c.name, c.pay!.payCents)} /> : undefined}
                />
              ))}
              {office.role !== "owner" ? <T variant="meta" muted>Pay is the Owner&apos;s to see, so the Owner sends offers from here. Dispatch can still offer on its own if it&apos;s allowed to.</T> : null}
            </Card>
          )}
        </>
      ) : null}

      <Heading>Checklist</Heading>
      <Card>
        {drawer.progress.checklist.length === 0 ? <T muted>No checklist on this visit.</T> : null}
        {drawer.progress.checklist.map((item) => (
          <Row key={item.id} icon={item.state === "done" ? "checkmark-circle" : item.state === "skipped" ? "remove-circle-outline" : "ellipse-outline"} title={item.label} subtitle={[item.section, item.state === "skipped" ? `Skipped: ${item.skipReason}` : null, item.by ? `${item.by}${item.at ? ` · ${time(item.at, tz)}` : ""}` : null].filter(Boolean).join(" · ") || null} />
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
              <T variant="metaStrong" muted>
                {label} · {photos.length}
              </T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                {photos.map((p) =>
                  p.url ? (
                    <Image key={p.id} source={{ uri: p.url }} style={{ width: 96, height: 96, borderRadius: radius.md, backgroundColor: theme.color.surfaceMuted }} contentFit="cover" accessibilityLabel={`${label} photo by ${p.by}, ${relative(p.uploadedAt, now)}`} />
                  ) : (
                    <View key={p.id} style={{ width: 96, height: 96, borderRadius: radius.md, backgroundColor: theme.color.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                      <T variant="meta" muted>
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
          <Card>
            {drawer.progress.reports.map((r) => (
              <Row key={r.id} icon={r.urgency === "urgent" ? "alert-circle" : "document-text-outline"} title={r.label} subtitle={`${r.text}\n${r.by} · ${r.statusWords}`} meta={relative(r.at, now)} />
            ))}
          </Card>
        </>
      ) : null}

      <Heading>Review</Heading>
      <Card>
        <Row icon="shield-checkmark-outline" title={quality} subtitle={drawer.quality.state.why ?? drawer.quality.review?.summary ?? (drawer.quality.paused ? "Quality is paused." : null)} />
        {drawer.quality.review ? (
          <>
            <Divider />
            <T variant="meta" muted>
              Round {drawer.quality.review.round} · {drawer.quality.review.status}
              {drawer.quality.review.decided ? ` · decided: ${drawer.quality.review.decided.outcome}` : ""}
            </T>
          </>
        ) : null}
        {drawer.quality.requests.map((q) => (
          <T key={q.id} variant="meta" muted>
            Request to {q.recipient}: {q.purpose.replace(/_/g, " ")} · {q.status}
          </T>
        ))}
      </Card>
    </Screen>
  );
}
