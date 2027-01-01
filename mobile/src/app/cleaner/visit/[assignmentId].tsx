/**
 * The cleaner's active visit (api.myWork.visit, the same record as their task link). The buttons follow what the
 * server reports: check in when it opens, breaks and check out while on site, back on site after leaving, then submit
 * once the server's own list of gaps is clear (or as incomplete with a note). Time punches, issues, delays and
 * submitting need a connection at that moment. Checklist ticks and photos wait on the phone when there is no signal
 * and show "Received" only once the server has confirmed them.
 */
import { useConvex, useMutation, useQuery } from "convex/react";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Linking, Platform, View } from "react-native";

import { Button, Card, Detail, Divider, Field, Heading, Notice, OfflineBanner, PageHeader, Pill, Row, Screen, Skeleton, T, type Tone } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { Areas, Before, BeforeArrival, Checklist, Issues, Photos, TimeSection, type ChecklistItem, type ServerPhoto } from "../../../components/visit";
import { locationFix, pickPhoto } from "../../../lib/capture";
import { api, type Id } from "../../../lib/convex";
import { messageOf } from "../../../lib/errors";
import { duration, time } from "../../../lib/format";
import { enqueue } from "../../../lib/offline/queue";
import { replay } from "../../../lib/offline/replay";
import type { ChecklistState, PhotoKind } from "../../../lib/offline/rules";
import { useOnline, useQueuedOps } from "../../../lib/offline/useQueue";
import { useCleaner, useMinute, useSession } from "../../../lib/session";
import { space } from "../../../lib/theme";

export { RouteError as ErrorBoundary } from "../../../components/RouteError";

const STATE_WORDS = { active: "Active", submitted: "Submitted", ended: "Ended", expired: "Closed", job_cancelled: "Cancelled", closed: "Closed" } as const;

export default function Visit() {
  const { assignmentId: raw } = useLocalSearchParams<{ assignmentId: string }>();
  const cleaner = useCleaner();
  const session = useSession();
  const client = useConvex();
  const now = useMinute();
  const online = useOnline();
  const companyId = cleaner.companyId as Id<"companies">;
  const assignmentId = raw as Id<"assignments">;
  const ids = { companyId, assignmentId };
  const data = useQuery(api.myWork.visit, { companyId, assignmentId, asOf: now });
  const ops = useQueuedOps({ owner: cleaner.userId, company: cleaner.companyId, assignment: raw });
  const checkIn = useMutation(api.myWork.checkInVisit);
  const checkOut = useMutation(api.myWork.checkOutVisit);
  const backOnSite = useMutation(api.myWork.backOnSiteVisit);
  const setBreak = useMutation(api.myWork.setBreak);
  const removePhoto = useMutation(api.myWork.removePhotoVisit);
  const submit = useMutation(api.myWork.submitVisit);
  const { busy, error, setError, run } = useRun();
  const [incomplete, setIncomplete] = useState(false);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);

  const onLost = useCallback(() => void session.leave(), [session]);
  const kick = useCallback(() => {
    if (online) void replay(client, { owner: cleaner.userId, company: cleaner.companyId }, onLost);
  }, [client, cleaner.userId, cleaner.companyId, online, onLost]);

  if (data === undefined)
    return (
      <Screen edges={[]}>
        <Skeleton lines={6} />
      </Screen>
    );

  if (!data.detail)
    return (
      <Screen edges={[]}>
        <Pill label={STATE_WORDS[data.state]} />
        <PageHeader title={data.past.serviceType} lead={data.past.when} />
        <Card>
          <T>{duration(data.past.time.netMinutes)} worked</T>
        </Card>
        <Notice title="This visit is finished" body="Its details are no longer shown on your phone. Ask the office if something needs changing." />
      </Screen>
    );

  const d = data.detail;
  const active = data.state === "active";
  const checkedIn = d.checkedInAt !== null;
  const onSite = d.time.openWork;
  const onBreak = d.time.openBreak;
  const submittedNow = d.completion !== null && !(d.returned && d.returned.at >= d.completion.submittedAt);
  const canWork = active && checkedIn && !submittedNow;
  const unsent = ops.filter((op) => op.state === "waiting" || op.state === "sending").length;
  const opensAt = d.checkInOpensAt;
  const notOpenYet = now < opensAt;
  const items = d.checklist as ChecklistItem[];

  const punch = (key: string, action: (fix: Awaited<ReturnType<typeof locationFix>>) => Promise<unknown>) =>
    run(key, async () => {
      const fix = await locationFix();
      await action(fix);
    });

  const tick = async (item: ChecklistItem, next: ChecklistState, skipReason?: string) => {
    setError(null);
    const result = await enqueue({ owner: cleaner.userId, company: cleaner.companyId, assignment: raw }, { kind: "checklist", itemId: item.id, state: next, expected: item.state, ...(skipReason ? { skipReason } : {}) });
    if (!result.ok) setError(result.reason);
    else kick();
  };

  const addPhoto = async (photoKind: PhotoKind, on: { itemId?: string; areaKey?: string } = {}) => {
    setError(null);
    try {
      const picked = await pickPhoto();
      if (!picked) return;
      const result = await enqueue({ owner: cleaner.userId, company: cleaner.companyId, assignment: raw }, { kind: "photo", photoKind, file: picked.uri, mime: picked.mime, bytes: picked.bytes, ...on });
      if (!result.ok) setError(result.reason);
      else kick();
    } catch (caught) {
      setError(messageOf(caught, "That photo couldn't be saved. Try again."));
    }
  };

  const confirmRemove = (photo: ServerPhoto) =>
    Alert.alert("Remove this photo?", undefined, [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void run("remove", () => removePhoto({ ...ids, evidenceId: photo.id as Id<"evidence"> })) },
    ]);

  const send = () =>
    run("submit", async () => {
      const result = await submit({ ...ids, incomplete, ...(note.trim() ? { note: note.trim() } : {}) });
      setDone(result.status === "already_submitted" ? "This visit was already submitted." : result.waitingOnCrew ? `Submitted. Waiting on ${result.waitingOnCrew} more of your crew before review.` : "Submitted for review.");
    });

  const confirmSubmit = () =>
    Alert.alert(incomplete ? "Submit as incomplete?" : "Submit this visit?", incomplete ? "The office will see your note about what was left." : "The office reviews it next. You can't change the checklist or photos after this.", [
      { text: "Not yet", style: "cancel" },
      { text: "Submit", onPress: () => void send() },
    ]);

  const status: [string, Tone] = submittedNow ? ["Submitted", "success"] : onBreak ? ["On break", "warning"] : onSite ? ["On site", "info"] : checkedIn ? ["Checked out", "neutral"] : [STATE_WORDS[data.state], "neutral"];

  const address = d.address ? [d.address.line1, d.address.line2, d.address.city, d.address.region, d.address.postalCode].filter(Boolean).join(", ") : null;
  const directions = () => {
    if (!d.address) return;
    const target = d.address.lat !== undefined && d.address.lng !== undefined ? `${d.address.lat},${d.address.lng}` : address ?? "";
    const q = encodeURIComponent(target);
    void Linking.openURL(Platform.OS === "ios" ? `https://maps.apple.com/?daddr=${q}` : `geo:0,0?q=${q}`);
  };

  return (
    <Screen edges={[]}>
      {!online ? <OfflineBanner waiting={unsent} /> : null}
      <View style={{ gap: space.sm }}>
        <Pill label={status[0]} tone={status[1]} icon={onSite && !submittedNow ? "radio-button-on" : undefined} />
        <PageHeader title={d.serviceType} lead={[d.customerFirstName, d.address?.city].filter(Boolean).join(" · ") || null} />
      </View>
      <Card>
        <Detail icon="time-outline">{`${d.when} · ${d.duration}`}</Detail>
        {d.place.length > 0 ? <Detail icon="home-outline">{d.place.join(" · ")}</Detail> : null}
        {d.mustFinishBy ? <Detail icon="flag-outline">{`Finish by ${d.mustFinishBy}`}</Detail> : null}
      </Card>

      {d.returned ? <Notice tone="warning" title="The office sent this back to you" body={d.returned.note} /> : null}
      {done ? <Notice tone="success" title={done} /> : null}
      {error ? <Notice tone="danger" title={error} /> : null}

      {active && !checkedIn ? (
        <>
          <Button
            title={notOpenYet ? `Check-in opens at ${time(opensAt, d.timezone)}` : "Check in"}
            icon="log-in-outline"
            onPress={() => void punch("in", (fix) => checkIn({ ...ids, ...(fix ?? {}) }))}
            busy={busy === "in"}
            disabled={!online || notOpenYet}
            accessibilityHint={online ? "Shares one location reading if you allow it" : "Needs a connection"}
          />
          <Before ids={ids} before={d.before} when={d.when} timezone={d.timezone} online={online} />
          <BeforeArrival ids={ids} late={d.late} online={online} onReleased={() => router.back()} />
        </>
      ) : null}

      {canWork && onSite ? (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Button title={onBreak ? "End break" : "Start break"} icon="cafe-outline" variant="outline" onPress={() => void run("break", () => setBreak({ ...ids, on: !onBreak }))} busy={busy === "break"} disabled={!online} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Check out" icon="log-out-outline" onPress={() => void punch("out", (fix) => checkOut({ ...ids, ...(fix ?? {}) }))} busy={busy === "out"} disabled={!online || onBreak} />
          </View>
        </View>
      ) : null}
      {canWork && !onSite ? <Button title="Back on site" icon="return-down-back-outline" variant="outline" onPress={() => void punch("back", (fix) => backOnSite({ ...ids, ...(fix ?? {}) }))} busy={busy === "back"} disabled={!online} /> : null}

      <Checklist items={items} ops={ops} photos={d.photos.item as ServerPhoto[]} canWork={canWork} why={!active ? null : !checkedIn ? "Check in to start the checklist." : submittedNow ? "Submitted. The checklist is locked." : null} onTick={(item, next, reason) => void tick(item, next, reason)} onPhoto={(itemId) => void addPhoto("item", { itemId })} />

      <Areas ids={ids} areas={d.areas} ops={ops} canWork={canWork} confirms={d.confirmsAreas} leadName={d.leadName} online={online} onPhoto={(kind, areaKey) => void addPhoto(kind, { areaKey })} />

      <Heading>Photos</Heading>
      <Photos title="Before" kind="before" required={d.required.before} each={d.required.each} photos={d.photos.before as ServerPhoto[]} ops={ops} canAdd={canWork} why={!checkedIn ? "Photos open once you check in." : null} onAdd={() => void addPhoto("before")} onRemove={confirmRemove} />
      <Photos title="After" kind="after" required={d.required.after} each={d.required.each} photos={d.photos.after as ServerPhoto[]} ops={ops} canAdd={canWork} why={null} onAdd={() => void addPhoto("after")} onRemove={confirmRemove} />
      {d.photos.issue.length > 0 || ops.some((op) => op.payload.kind === "photo" && op.payload.photoKind === "issue") ? <Photos title="Issue photos" kind="issue" required={0} photos={d.photos.issue as ServerPhoto[]} ops={ops} canAdd={active && !submittedNow} why={null} onAdd={() => void addPhoto("issue")} onRemove={confirmRemove} /> : null}

      {active ? <Issues ids={ids} reports={d.reports} online={online} canPhoto={!submittedNow} onPhoto={() => void addPhoto("issue")} /> : null}

      {canWork ? (
        <>
          <Heading>Submit</Heading>
          <Card>
            {d.beforeSubmit.length > 0 ? (
              <View style={{ gap: space.xs }}>
                <T variant="bodyStrong">Before you submit</T>
                {d.beforeSubmit.map((gap) => (
                  <T key={gap} muted>
                    • {gap}
                  </T>
                ))}
              </View>
            ) : (
              <T>Everything the office asked for is in.</T>
            )}
            {unsent ? <Notice tone="warning" title={`${unsent} saved ${unsent === 1 ? "change hasn't" : "changes haven't"} reached the office yet`} body="Submit once they show Received." /> : null}
            <Divider />
            <Row icon={incomplete ? "checkbox-outline" : "square-outline"} title="Some work wasn't finished" subtitle="Submit as incomplete and say what was left" onPress={() => setIncomplete(!incomplete)} accessibilityLabel={`Some work wasn't finished, ${incomplete ? "on" : "off"}`} />
            {incomplete || d.beforeSubmit.length > 0 ? <Field label={incomplete ? "What was left, and why" : "Note for the office (optional)"} value={note} onChangeText={setNote} multiline /> : null}
            <Button title={incomplete ? "Submit as incomplete" : "Submit visit"} icon="checkmark-done-outline" onPress={confirmSubmit} busy={busy === "submit"} disabled={!online || unsent > 0 || (incomplete && note.trim().length < 3) || (!incomplete && d.beforeSubmit.length > 0)} />
          </Card>
        </>
      ) : null}

      {d.completion ? (
        <Card>
          <T variant="bodyStrong">{d.completion.incomplete ? "Submitted as incomplete" : "Submitted for review"}</T>
          <T muted>{time(d.completion.submittedAt, d.timezone)}</T>
          {d.completion.note ? <T>{d.completion.note}</T> : null}
        </Card>
      ) : null}

      {checkedIn ? <TimeSection ids={ids} timezone={d.timezone} startsAt={d.startsAt} time={d.time} online={online} /> : null}

      <Heading>Getting there</Heading>
      <Card>
        {address ? <Row icon="navigate-outline" title={address} subtitle="Directions" onPress={directions} /> : null}
        {d.accessInstructions ? <Row icon="key-outline" title="Getting in" subtitle={d.accessInstructions} /> : null}
        {d.customerAccess ? <Row icon="home-outline" title="Customer access" subtitle={d.customerAccess} /> : null}
        {d.parking ? <Row icon="car-outline" title="Parking" subtitle={d.parking} /> : null}
        {d.site?.entryRules ? <Row icon="business-outline" title="Building rules" subtitle={d.site.entryRules} /> : null}
        {d.site?.storage ? <Row icon="cube-outline" title="Storage" subtitle={d.site.storage} /> : null}
        {d.site?.equipment ? <Row icon="construct-outline" title="Equipment" subtitle={d.site.equipment} /> : null}
        {d.site?.safety ? <Row icon="shield-checkmark-outline" title="Site safety" subtitle={d.site.safety} /> : null}
        {!address && !d.accessInstructions && !d.parking ? <T muted>The office hasn&apos;t added directions yet.</T> : null}
      </Card>

      <Heading>The job</Heading>
      <Card>
        <T>{d.scope}</T>
        {d.extras.length > 0 ? <Row icon="add-circle-outline" title="Extras" subtitle={d.extras.join("\n")} /> : null}
        {d.instructions ? <Row icon="document-text-outline" title="Instructions" subtitle={d.instructions} /> : null}
        {d.crewNotes ? <Row icon="people-outline" title="Crew notes" subtitle={d.crewNotes} /> : null}
        {d.guidance.map((g) => (
          <Row key={g.title} icon="information-circle-outline" title={g.title} subtitle={g.text} />
        ))}
        {d.crewSize > 1 ? <Row icon="people-circle-outline" title={`Crew of ${d.crewSize}${d.leadName ? ` · lead ${d.leadName}` : ""}`} subtitle={d.crew.map((c) => `${c.you ? "You" : c.name}${c.checkedIn ? " · checked in" : ""}${c.submitted ? " · submitted" : ""}`).join("\n")} /> : null}
        {d.estimatedPay ? <Row icon="wallet-outline" title={`Estimated pay ${d.estimatedPay}`} subtitle="An estimate, not earnings. Earnings come after review." /> : null}
      </Card>

      <Card>
        <T variant="bodyStrong">Safety</T>
        <T muted>{d.safety.guidance}</T>
        {d.safety.phone ? <Button title={`Call ${d.safety.phone}`} icon="call-outline" variant="outline" onPress={() => void Linking.openURL(`tel:${d.safety.phone}`)} /> : null}
      </Card>
    </Screen>
  );
}
