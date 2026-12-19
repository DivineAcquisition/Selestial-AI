/**
 * Schedule: offers to answer, then upcoming, unfinished and past visits, then the cleaner's own time with any
 * corrections. Accepting and declining always go to the server at that moment (api.myWork.answer re-checks
 * everything, as a link or a text would); they never wait in the offline queue.
 */
import { useMutation, useQuery } from "convex/react";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";

import { AppHeader } from "../../../components/AppHeader";
import { VisitRow } from "../../../components/cleaner";
import { Button, Card, Chip, Divider, Empty, Heading, Notice, OfflineBanner, Pill, Row, Screen, Skeleton, T } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { api, type Id } from "../../../lib/convex";
import { duration, relative } from "../../../lib/format";
import { useOnline } from "../../../lib/offline/useQueue";
import { useCleaner, useMinute } from "../../../lib/session";
import { space } from "../../../lib/theme";

const VIEWS = [
  { key: "upcoming", label: "Upcoming" },
  { key: "unfinished", label: "Unfinished" },
  { key: "past", label: "Past" },
] as const;

const CORRECTION_WORDS = { pending: ["Waiting for the office", "accent"], approved: ["Approved", "success"], declined: ["Declined", "danger"], withdrawn: ["Withdrawn", "neutral"] } as const;

export default function Schedule() {
  const cleaner = useCleaner();
  const now = useMinute();
  const online = useOnline();
  const companyId = cleaner.companyId as Id<"companies">;
  const home = useQuery(api.myWork.home, { companyId, asOf: now });
  const answer = useMutation(api.myWork.answer);
  const withdraw = useMutation(api.myWork.withdrawTimeCorrection);
  const { busy, error, run } = useRun();
  const [result, setResult] = useState<string | null>(null);
  const [view, setView] = useState<(typeof VIEWS)[number]["key"]>("upcoming");

  const respond = (assignmentId: string, accept: boolean) =>
    run(`${accept ? "accept" : "decline"}:${assignmentId}`, async () => {
      setResult(null);
      const outcome = await answer({ companyId, assignmentId: assignmentId as Id<"assignments">, accept });
      if (outcome.status === "refused") throw { data: { message: outcome.message } };
      if (outcome.status === "accepted") {
        setResult("Accepted. It's on your schedule.");
        router.push(`/cleaner/visit/${assignmentId}`);
      } else setResult(outcome.status === "expired" ? "This offer had already closed." : "Declined. The office has been told.");
    });

  const confirmDecline = (assignmentId: string) =>
    Alert.alert("Decline this offer?", "The office will offer it to someone else.", [
      { text: "Keep it", style: "cancel" },
      { text: "Decline", style: "destructive", onPress: () => void respond(assignmentId, false) },
    ]);

  const list = home ? home[view] : [];
  const time = home?.time.filter((t) => t.corrections.length > 0 || t.flagged || t.open) ?? [];

  return (
    <Screen>
      <AppHeader />
      <T variant="display" accessibilityRole="header">
        Schedule
      </T>
      {!online ? <OfflineBanner /> : null}
      {error ? <Notice tone="danger" title={error} /> : null}
      {result ? <Notice tone="success" title={result} /> : null}

      {home === undefined ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <Heading>Offers</Heading>
          {home.offers.length === 0 ? (
            <Card>
              <Empty icon="mail-open-outline" title="No offers right now" body="When the office offers you a visit, it shows up here." />
            </Card>
          ) : (
            home.offers.map((o) => (
              <Card key={o.assignmentId}>
                <View style={{ gap: space.xs }}>
                  <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center", flexWrap: "wrap" }}>
                    <T variant="bodyStrong">{o.serviceType}</T>
                    {o.backup ? <Pill label="Backup" tone="warning" /> : null}
                    <Pill label={`Answer ${o.respondByWords}`} tone="accent" />
                  </View>
                  <T>{[o.when, o.duration].join(" · ")}</T>
                  <T muted>{[...o.place, o.area].filter(Boolean).join(" · ")}</T>
                  <T variant="meta" muted>
                    {o.role} · estimated pay {o.estimatedPay}
                  </T>
                </View>
                <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.md }}>
                  <View style={{ flex: 1 }}>
                    <Button title="Accept" icon="checkmark" onPress={() => void respond(o.assignmentId, true)} busy={busy === `accept:${o.assignmentId}`} disabled={!online || cleaner.ended} accessibilityHint={online ? undefined : "Needs a connection"} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button title="Decline" variant="secondary" onPress={() => confirmDecline(o.assignmentId)} busy={busy === `decline:${o.assignmentId}`} disabled={!online} />
                  </View>
                </View>
              </Card>
            ))
          )}

          <View style={{ flexDirection: "row", gap: space.sm }}>
            {VIEWS.map((v) => (
              <Chip key={v.key} label={`${v.label}${home[v.key].length ? ` ${home[v.key].length}` : ""}`} selected={view === v.key} onPress={() => setView(v.key)} />
            ))}
          </View>
          <Card>
            {list.length === 0 ? <Empty icon="calendar-clear-outline" title={`No ${VIEWS.find((v) => v.key === view)?.label.toLowerCase()} visits`} /> : list.map((v) => <VisitRow key={v.assignmentId} visit={v} />)}
          </Card>

          {time.length > 0 ? (
            <>
              <Heading>Your time</Heading>
              <Card>
                {time.map((t, index) => (
                  <View key={t.assignmentId} style={{ gap: space.xs }}>
                    {index > 0 ? <Divider /> : null}
                    <Row
                      icon={t.flagged ? "alert-circle-outline" : "time-outline"}
                      title={t.when ?? "Visit"}
                      subtitle={`${duration(t.netMinutes)} worked${t.breakMinutes ? ` · ${duration(t.breakMinutes)} break` : ""}${t.open ? " · still checked in" : ""}${t.flagged ? " · needs a look" : ""}`}
                      onPress={() => router.push(`/cleaner/visit/${t.assignmentId}`)}
                    />
                    {t.corrections.map((c) => (
                      <View key={c.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.xl }}>
                        <View style={{ flex: 1, gap: 2 }}>
                          <T variant="meta">{c.reason}</T>
                          <T variant="meta" muted>
                            {relative(c.at, now)}
                            {c.note ? ` · ${c.note}` : ""}
                          </T>
                        </View>
                        <Pill label={CORRECTION_WORDS[c.status][0]} tone={CORRECTION_WORDS[c.status][1]} />
                        {c.status === "pending" ? <Button compact title="Withdraw" variant="ghost" busy={busy === `withdraw:${c.id}`} disabled={!online} onPress={() => void run(`withdraw:${c.id}`, () => withdraw({ companyId, correctionId: c.id }))} /> : null}
                      </View>
                    ))}
                  </View>
                ))}
              </Card>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
