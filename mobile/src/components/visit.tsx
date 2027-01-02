/**
 * Sections of the cleaner's visit screen. Every button comes from the state the server reports, and every refusal
 * shows the server's own words. Checklist ticks and photos go through the offline queue; everything else here (time,
 * issues, delays, corrections) is sent at the moment it happens and needs a connection.
 */
import { Ionicons } from "@expo/vector-icons";
import { useMutation } from "convex/react";
import { Image } from "expo-image";
import { useState } from "react";
import { Alert, Pressable, View } from "react-native";

import { api, type Id } from "../lib/convex";
import { atLocalTime, clockOf, duration, relative, time } from "../lib/format";
import { discard } from "../lib/offline/queue";
import { label as opLabel, type ChecklistState, type Op } from "../lib/offline/rules";
import { useMinute } from "../lib/session";
import { radius, space, useTheme } from "../lib/theme";
import { Button, Card, Chip, Divider, Field, Figure, Heading, Notice, Pill, Row, T, type Tone } from "./ui";
import { useRun } from "./useRun";

type Ids = { companyId: Id<"companies">; assignmentId: Id<"assignments"> };

export type ChecklistItem = { id: string; section: string | null; areaKey: string | null; label: string; instruction: string | null; requiresPhoto: boolean; state: ChecklistState; skipReason: string | null; by: string | null; at: number | null };
export type ServerPhoto = { id: string; url: string | null; mine: boolean; by: string; itemId: string | null; areaKey: string | null; uploadedAt: number };

const OP_TONE: Record<Op["state"], Tone> = { waiting: "warning", sending: "info", received: "success", conflict: "danger", failed: "danger" };

/** The newest queued tick for an item, if any is still worth showing. */
function latestTick(ops: readonly Op[], itemId: string): Op | undefined {
  return [...ops].reverse().find((op) => op.payload.kind === "checklist" && op.payload.itemId === itemId);
}

export function QueuedNotice({ op }: { op: Op }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
      <Pill label={opLabel(op)} tone={OP_TONE[op.state]} />
      {op.state === "conflict" || op.state === "failed" ? <Button compact title="OK" variant="ghost" onPress={() => void discard(op.id)} accessibilityHint="Removes this saved change from the phone" /> : null}
    </View>
  );
}

export function Checklist({ items, ops, photos, canWork, why, onTick, onPhoto }: { items: ChecklistItem[]; ops: readonly Op[]; photos: ServerPhoto[]; canWork: boolean; why: string | null; onTick: (item: ChecklistItem, next: ChecklistState, skipReason?: string) => void; onPhoto: (itemId: string) => void }) {
  const theme = useTheme();
  const [skipping, setSkipping] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  // Tasks belong to their area by its id where they have one, so two areas with the same name stay apart.
  const areaOf = (i: ChecklistItem) => i.areaKey ?? `name:${i.section ?? ""}`;
  const sections = [...new Map(items.map((i) => [areaOf(i), i.section ?? ""]))];
  const done = items.filter((i) => i.state !== "pending").length;

  if (items.length === 0) return null;
  return (
    <>
      <Heading action={<Pill label={`${done} of ${items.length}`} tone={done === items.length ? "success" : "neutral"} />}>Checklist</Heading>
      {why ? <Notice title={why} /> : null}
      <Card>
        {sections.map(([key, section]) => (
          <View key={key} style={{ gap: space.xs }}>
            {section ? (
              <T variant="metaStrong" color={theme.color.brandLabel} style={{ marginTop: space.xs }}>
                {section}
              </T>
            ) : null}
            {items
              .filter((i) => areaOf(i) === key)
              .map((item) => {
                const op = latestTick(ops, item.id);
                // A waiting tick shows as made; once received, the server's own state (already updated) is shown.
                const pending = op && (op.state === "waiting" || op.state === "sending") && op.payload.kind === "checklist" ? op.payload : null;
                const shown = pending ? pending.state : item.state;
                const hasPhoto = photos.some((p) => p.itemId === item.id) || ops.some((o) => o.payload.kind === "photo" && o.payload.itemId === item.id && o.state !== "failed");
                const tick = () => {
                  if (shown === "done" || shown === "skipped") return onTick(item, "pending");
                  if (item.requiresPhoto && !hasPhoto) return onPhoto(item.id);
                  onTick(item, "done");
                };
                return (
                  <View key={item.id} style={{ gap: 0 }}>
                    <Pressable
                      onPress={canWork ? tick : undefined}
                      disabled={!canWork}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: shown === "done", disabled: !canWork }}
                      accessibilityLabel={`${item.label}${item.requiresPhoto ? ", needs a photo" : ""}${shown === "skipped" ? ", skipped" : ""}`}
                      style={{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 }}
                    >
                      <View style={{ width: 24, height: 24, borderRadius: radius.badge, borderWidth: 1.5, borderColor: shown === "done" ? theme.color.brand : shown === "skipped" ? theme.color.lineStrong : theme.color.lineField, backgroundColor: shown === "done" ? theme.color.brand : shown === "skipped" ? theme.color.surfaceSecondary : theme.color.field, alignItems: "center", justifyContent: "center", opacity: canWork ? 1 : 0.6 }}>
                        {shown === "done" ? <Ionicons name="checkmark" size={16} color={theme.color.textOnBrand} /> : shown === "skipped" ? <Ionicons name="remove" size={16} color={theme.color.textTertiary} /> : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <T color={shown === "skipped" ? theme.color.textTertiary : undefined} style={shown === "skipped" ? { textDecorationLine: "line-through" } : undefined}>
                          {item.label}
                        </T>
                        {item.instruction ? (
                          <T variant="support" muted>
                            {item.instruction}
                          </T>
                        ) : null}
                        {item.requiresPhoto ? (
                          <T variant="support" muted>
                            {hasPhoto ? "Photo added" : "Needs a photo"}
                          </T>
                        ) : null}
                        {shown === "skipped" && (pending?.skipReason ?? item.skipReason) ? (
                          <T variant="support" muted>
                            Skipped: {pending?.skipReason ?? item.skipReason}
                          </T>
                        ) : null}
                      </View>
                      {item.requiresPhoto && canWork ? <Button compact title={hasPhoto ? "Another" : "Photo"} icon="camera-outline" variant="ghost" onPress={() => onPhoto(item.id)} /> : null}
                    </Pressable>
                    {op ? <QueuedNotice op={op} /> : null}
                    {canWork && shown === "pending" ? (
                      skipping === item.id ? (
                        <View style={{ gap: space.sm }}>
                          <Field label="Why can't this be done?" value={reason} onChangeText={setReason} />
                          <View style={{ flexDirection: "row", gap: space.sm }}>
                            <Button
                              compact
                              title="Skip item"
                              disabled={reason.trim().length < 3}
                              onPress={() => {
                                onTick(item, "skipped", reason.trim());
                                setSkipping(null);
                                setReason("");
                              }}
                            />
                            <Button compact title="Cancel" variant="ghost" onPress={() => setSkipping(null)} />
                          </View>
                        </View>
                      ) : (
                        <Pressable onPress={() => setSkipping(item.id)} accessibilityRole="button" accessibilityLabel={`Can't do ${item.label}`} hitSlop={8} style={{ alignSelf: "flex-start", marginLeft: 36, marginTop: -6, marginBottom: space.sm }}>
                          <T variant="supportStrong" color={theme.color.brandLabel}>
                            Can&apos;t do this
                          </T>
                        </Pressable>
                      )
                    ) : null}
                  </View>
                );
              })}
          </View>
        ))}
      </Card>
    </>
  );
}

function Thumb({ uri, caption, onLongPress }: { uri: string | null; caption: string; onLongPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onLongPress={onLongPress} accessibilityLabel={caption} accessibilityHint={onLongPress ? "Long press to remove" : undefined} style={{ width: 92, gap: 4 }}>
      {uri ? <Image source={{ uri }} style={{ width: 92, height: 92, borderRadius: radius.row, backgroundColor: theme.color.surfaceSecondary }} contentFit="cover" /> : <View style={{ width: 92, height: 92, borderRadius: radius.row, backgroundColor: theme.color.surfaceSecondary }} />}
      <T variant="support" muted numberOfLines={2}>
        {caption}
      </T>
    </Pressable>
  );
}

export function Photos({ title, kind, required, each = false, photos, ops, canAdd, why, onAdd, onRemove }: { title: string; kind: "before" | "after" | "issue"; required: number; /** Asked of every cleaner on the visit, so only your own count. */ each?: boolean; photos: ServerPhoto[]; ops: readonly Op[]; canAdd: boolean; why: string | null; onAdd: () => void; onRemove: (photo: ServerPhoto) => void }) {
  const now = useMinute();
  const queued = ops.filter((op) => op.payload.kind === "photo" && op.payload.photoKind === kind && op.state !== "received");
  const counted = each ? photos.filter((p) => p.mine).length : photos.length;
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <T variant="card" style={{ flex: 1 }}>
          {title}
        </T>
        {required ? <Pill label={`${counted} of ${required}${each ? " from you" : ""}`} tone={counted >= required ? "success" : "warning"} /> : <Pill label={`${photos.length}`} />}
      </View>
      {photos.length + queued.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {photos.map((p) => (
            <Thumb key={p.id} uri={p.url} caption={p.mine ? `You · ${relative(p.uploadedAt, now)}` : p.by} onLongPress={p.mine && canAdd ? () => onRemove(p) : undefined} />
          ))}
          {queued.map((op) => (
            <View key={op.id} style={{ gap: 4 }}>
              <Thumb uri={op.payload.kind === "photo" ? op.payload.file : null} caption={opLabel(op)} />
              {op.state === "conflict" || op.state === "failed" ? <Button compact title="OK" variant="ghost" onPress={() => void discard(op.id)} /> : null}
            </View>
          ))}
        </View>
      ) : null}
      {why ? (
        <T variant="support" muted>
          {why}
        </T>
      ) : null}
      <Button title={`Add ${kind === "issue" ? "a photo of the issue" : `${kind} photo`}`} icon="camera-outline" variant="outline" onPress={onAdd} disabled={!canAdd} />
    </Card>
  );
}

export type VisitArea = { key: string; name: string; photos: boolean; confirm: boolean; before: number; after: number; revision: number; outcome: { status: AreaStatus; note: string | null; by: string; at: number } | null };
type AreaStatus = "complete" | "partial" | "not_done";
const AREA_WORDS: Record<AreaStatus, [string, Tone]> = { complete: ["Complete", "success"], partial: ["Partial", "warning"], not_done: ["Not done", "danger"] };
const AREA_CHOICES = Object.keys(AREA_WORDS) as AreaStatus[];

/**
 * Areas the service's checklist gave a rule of their own: a before and an after photo of the area, the crew lead saying how
 * it was left, or both. Photos wait on the phone like any other; saying how an area was left needs a connection.
 */
export function Areas({ ids, areas, ops, canWork, confirms, leadName, online, onPhoto }: { ids: Ids; areas: VisitArea[]; ops: readonly Op[]; canWork: boolean; confirms: boolean; leadName: string | null; online: boolean; onPhoto: (kind: "before" | "after", areaKey: string) => void }) {
  const confirm = useMutation(api.myWork.confirmAreaVisit);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState<{ key: string; status: AreaStatus } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [note, setNote] = useState("");
  if (areas.length === 0) return null;
  const save = (area: VisitArea, status: AreaStatus) => {
    setFailed(area.key);
    return run(`area:${area.key}`, async () => {
      await confirm({ ...ids, areaKey: area.key, status, revision: area.revision, ...(status !== "complete" ? { note: note.trim() } : {}) });
      setOpen(null);
      setNote("");
    });
  };
  return (
    <>
      <Heading>Areas</Heading>
      {areas.map((area) => {
        const waiting = ops.filter((op) => op.payload.kind === "photo" && op.payload.areaKey === area.key && op.state !== "received");
        const choosing = open?.key === area.key ? open.status : null;
        return (
          <Card key={area.key}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <T variant="card" style={{ flex: 1 }}>
                {area.name}
              </T>
              {area.outcome ? <Pill label={AREA_WORDS[area.outcome.status][0]} tone={AREA_WORDS[area.outcome.status][1]} /> : null}
            </View>
            {area.outcome ? (
              <T variant="support" muted>
                {`${area.outcome.by} confirmed it${area.outcome.note ? `: ${area.outcome.note}` : "."}`}
              </T>
            ) : null}
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {(["before", "after"] as const).map((kind) => (
                <View key={kind} style={{ flex: 1 }}>
                  <Button compact title={`${kind === "before" ? "Before" : "After"} · ${area[kind]}`} icon="camera-outline" variant="outline" onPress={() => onPhoto(kind, area.key)} disabled={!canWork} accessibilityHint={`Adds ${kind === "before" ? "a before" : "an after"} photo of ${area.name}`} />
                </View>
              ))}
            </View>
            {waiting.map((op) => (
              <QueuedNotice key={op.id} op={op} />
            ))}
            {area.confirm && canWork ? (
              confirms ? (
                <View style={{ gap: space.sm }}>
                  <T variant="support" muted>
                    How was it left?
                  </T>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                    {AREA_CHOICES.map((status) => (
                      <Chip
                        key={status}
                        label={AREA_WORDS[status][0]}
                        selected={(choosing ?? area.outcome?.status) === status}
                        onPress={() => {
                          if (!online || busy) return;
                          setNote("");
                          if (status === "complete") void save(area, status);
                          else setOpen({ key: area.key, status });
                        }}
                      />
                    ))}
                  </View>
                  {choosing ? (
                    <>
                      <Field label={`What was left in ${area.name}?`} value={note} onChangeText={setNote} multiline />
                      <Button compact title="Save" onPress={() => void save(area, choosing)} busy={busy === `area:${area.key}`} disabled={!online || note.trim().length < 3} />
                      <Button compact title="Cancel" variant="ghost" onPress={() => setOpen(null)} />
                    </>
                  ) : null}
                  {error && failed === area.key ? <Notice tone="danger" title={error} /> : null}
                </View>
              ) : (
                <T variant="support" muted>
                  {`The crew lead${leadName ? `, ${leadName},` : ""} confirms this area.`}
                </T>
              )
            ) : null}
          </Card>
        );
      })}
    </>
  );
}

const ISSUE_CATEGORIES = [
  ["no_access", "Can't get in"],
  ["running_late", "Running late"],
  ["supplies", "Missing supplies"],
  ["condition_differs", "Not as booked"],
  ["extra_work", "Asked for more work"],
  ["damage_safety", "Damage or safety"],
  ["unable_to_finish", "Can't finish"],
  ["other", "Something else"],
] as const;

type Report = { id: string; categoryLabel: string | null; text: string; statusWords: string; owner: string | null; meanwhile: string | null; decisionNote: string | null; urgency: string | null; at: number };

export function Issues({ ids, reports, online, onPhoto, canPhoto }: { ids: Ids; reports: Report[]; online: boolean; onPhoto: () => void; canPhoto: boolean }) {
  const report = useMutation(api.myWork.reportIssueVisit);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<(typeof ISSUE_CATEGORIES)[number][0] | null>(null);
  const [text, setText] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const send = () =>
    run("issue", async () => {
      if (!category) return;
      const result = await report({ ...ids, category, text: text.trim() });
      setSent(`${result.owner} has it. ${result.meanwhile}`);
      setOpen(false);
      setText("");
      setCategory(null);
    });
  return (
    <>
      <Heading>Issues</Heading>
      {sent ? <Notice tone="success" title="Sent to the office" body={sent} /> : null}
      {reports.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
            <T variant="card" style={{ flex: 1 }}>
              {r.categoryLabel ?? "Report"}
            </T>
            <Pill label={r.statusWords} tone={r.urgency === "urgent" ? "danger" : "info"} />
          </View>
          <T>{r.text}</T>
          {r.meanwhile ? (
            <T variant="support" muted>
              Meanwhile: {r.meanwhile}
            </T>
          ) : null}
          {r.decisionNote ? <T variant="support">Office: {r.decisionNote}</T> : null}
        </Card>
      ))}
      {open ? (
        <Card>
          <T variant="card">What&apos;s happening?</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {ISSUE_CATEGORIES.map(([key, words]) => (
              <Chip key={key} label={words} selected={category === key} onPress={() => setCategory(key)} />
            ))}
          </View>
          <Field label="Tell the office" value={text} onChangeText={setText} multiline />
          {error ? <Notice tone="danger" title={error} /> : null}
          <Button title="Send to the office" icon="send" onPress={() => void send()} busy={busy === "issue"} disabled={!online || !category || text.trim().length < 3} accessibilityHint={online ? undefined : "Needs a connection"} />
          <Button title="Add a photo of it" icon="camera-outline" variant="outline" onPress={onPhoto} disabled={!canPhoto} />
          <Button title="Cancel" variant="ghost" onPress={() => setOpen(false)} />
        </Card>
      ) : (
        <Button title="Report an issue" icon="alert-circle-outline" variant="outline" onPress={() => setOpen(true)} />
      )}
    </>
  );
}

const WAY_CHOICES = [10, 20, 30, 45];

type Said = { reconfirmedAt: number | null; onTheWayAt: number | null; canReconfirm: boolean; canSayOnTheWay: boolean };

/** What the company asked before the visit: still coming, then on the way. Each is one tap, and neither checks them in. */
export function Before({ ids, before, when, timezone, online }: { ids: Ids; before: Said; when: string; timezone: string; online: boolean }) {
  const reconfirm = useMutation(api.myWork.confirmAttendanceVisit);
  const onMyWay = useMutation(api.myWork.onMyWayVisit);
  const { busy, error, run } = useRun();
  const [minutes, setMinutes] = useState<number | null>(null);
  if (before.onTheWayAt) return <Notice tone="success" title="You're on your way" body={`We told the office at ${time(before.onTheWayAt, timezone)}. Check in here when you arrive.`} />;
  if (before.canSayOnTheWay)
    return (
      <Card>
        <T variant="card">Leaving for this job?</T>
        <T muted>How long until you arrive? You can leave this out.</T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {WAY_CHOICES.map((m) => (
            <Chip key={m} label={`${m} min`} selected={minutes === m} onPress={() => setMinutes(minutes === m ? null : m)} />
          ))}
        </View>
        {error ? <Notice tone="danger" title={error} /> : null}
        <Button title="I'm on my way" onPress={() => void run("way", () => onMyWay({ ...ids, ...(minutes ? { etaMinutes: minutes } : {}) }))} busy={busy === "way"} disabled={!online} />
      </Card>
    );
  if (before.canReconfirm)
    return (
      <Card>
        <T variant="card">Still coming?</T>
        <T muted>{`Your job is ${when}. Tell the office you'll be there. It stays yours either way.`}</T>
        {error ? <Notice tone="danger" title={error} /> : null}
        <Button title="Yes, I'll be there" onPress={() => void run("coming", () => reconfirm(ids))} busy={busy === "coming"} disabled={!online} />
      </Card>
    );
  return before.reconfirmedAt ? <Notice tone="success" title="Thanks, you're confirmed" body="You told the office you'll be there." /> : null;
}

const ETA_CHOICES = [10, 20, 30, 45, 60];

export function BeforeArrival({ ids, late, online, onReleased }: { ids: Ids; late: { reportedAt: number; etaAt: number; reason?: string } | null; online: boolean; onReleased: () => void }) {
  const now = useMinute();
  const delay = useMutation(api.myWork.reportDelayVisit);
  const cannot = useMutation(api.myWork.cannotAttendVisit);
  const { busy, error, run } = useRun();
  const [mode, setMode] = useState<"late" | "cannot" | null>(null);
  const [eta, setEta] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState<string | null>(null);

  const sendLate = () =>
    run("late", async () => {
      if (!eta) return;
      const result = await delay({ ...ids, etaMinutes: eta, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setSent(`The office knows you'll be there ${result.etaWords}.`);
      setMode(null);
      setReason("");
    });
  const sendCannot = () =>
    Alert.alert("Give this visit back?", "The office will find someone else. This can't be undone from the app.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Give it back",
        style: "destructive",
        onPress: () =>
          void run("cannot", async () => {
            await cannot({ ...ids, reason: reason.trim() });
            onReleased();
          }),
      },
    ]);

  return (
    <>
      {sent ? <Notice tone="success" title={sent} /> : late ? <Notice tone="warning" title="You told the office you're running late" body={`Reported ${relative(late.reportedAt, now)}${late.reason ? ` · ${late.reason}` : ""}`} /> : null}
      {error ? <Notice tone="danger" title={error} /> : null}
      {mode === "late" ? (
        <Card>
          <T variant="card">How late will you be?</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {ETA_CHOICES.map((m) => (
              <Chip key={m} label={`${m} min`} selected={eta === m} onPress={() => setEta(m)} />
            ))}
          </View>
          <Field label="Reason (optional)" value={reason} onChangeText={setReason} />
          <Button title="Tell the office" onPress={() => void sendLate()} busy={busy === "late"} disabled={!online || !eta} />
          <Button title="Cancel" variant="ghost" onPress={() => setMode(null)} />
        </Card>
      ) : mode === "cannot" ? (
        <Card>
          <T variant="card">Why can&apos;t you make it?</T>
          <Field label="Reason" value={reason} onChangeText={setReason} multiline />
          <Button title="Give the visit back" variant="destructive" onPress={sendCannot} busy={busy === "cannot"} disabled={!online || reason.trim().length < 3} />
          <Button title="Cancel" variant="ghost" onPress={() => setMode(null)} />
        </Card>
      ) : (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Button title="Running late" icon="time-outline" variant="outline" onPress={() => setMode("late")} disabled={!online} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Can't make it" icon="close-circle-outline" variant="outline" onPress={() => setMode("cannot")} disabled={!online} />
          </View>
        </View>
      )}
    </>
  );
}

type TimeEntry = { id: string; kind: "work" | "break"; startedAt: number; endedAt: number | null; flag: "checkout_missing" | "overlap" | null };
type Correction = { id: string; kind: "work" | "break"; entryId: string | null; reason: string; status: "pending" | "approved" | "declined" | "withdrawn"; note: string | null; at: number };
const CORRECTION_TONE: Record<Correction["status"], [string, Tone]> = { pending: ["Waiting for the office", "info"], approved: ["Approved", "success"], declined: ["Declined", "danger"], withdrawn: ["Withdrawn", "neutral"] };

export function TimeSection({ ids, timezone, startsAt, time: t, online }: { ids: Ids; timezone: string; startsAt: number; time: { workMinutes: number; breakMinutes: number; netMinutes: number; entries: TimeEntry[]; corrections: Correction[] }; online: boolean }) {
  const request = useMutation(api.myWork.requestTimeCorrection);
  const withdraw = useMutation(api.myWork.withdrawTimeCorrection);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [entryId, setEntryId] = useState<string | null>(null);
  const [kind, setKind] = useState<"work" | "break">("work");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const entry = t.entries.find((e) => e.id === entryId);
  const anchor = entry?.startedAt ?? startsAt;

  const pick = (e: TimeEntry | null) => {
    setEntryId(e?.id ?? null);
    setKind(e?.kind ?? "work");
    setStart(e ? clockOf(e.startedAt, timezone) : "");
    setEnd(e?.endedAt ? clockOf(e.endedAt, timezone) : "");
  };

  const send = () =>
    run("correction", async () => {
      const startedAt = start.trim() ? atLocalTime(anchor, start, timezone) : undefined;
      const endedAt = end.trim() ? atLocalTime(anchor, end, timezone) : undefined;
      if (startedAt === null || endedAt === null) throw { data: { message: "Write times as HH:MM, for example 09:30 or 14:05." } };
      const changedStart = entry && startedAt === entry.startedAt ? undefined : startedAt;
      const changedEnd = entry && endedAt === (entry.endedAt ?? undefined) ? undefined : endedAt;
      await request({ ...ids, kind, reason: reason.trim(), ...(entry ? { entryId: entry.id as Id<"timeEntries"> } : {}), ...(changedStart !== undefined ? { startedAt: changedStart } : {}), ...(changedEnd !== undefined ? { endedAt: changedEnd } : {}) });
      setOpen(false);
      setReason("");
    });

  return (
    <>
      <Heading>Your time</Heading>
      <Card>
        <Figure label="Worked" value={duration(t.netMinutes)} detail={t.breakMinutes ? `${duration(t.breakMinutes)} on break` : null} size="figure" icon="time-outline" />
        {t.entries.map((e) => (
          <Row key={e.id} icon={e.kind === "break" ? "cafe-outline" : "log-in-outline"} iconTone={e.flag ? "warning" : "neutral"} title={`${e.kind === "break" ? "Break" : "Work"} · ${time(e.startedAt, timezone)} – ${e.endedAt ? time(e.endedAt, timezone) : "now"}`} subtitle={e.flag === "checkout_missing" ? "Check-out missing" : e.flag === "overlap" ? "Overlaps another entry" : null} />
        ))}
        {t.corrections.map((c) => (
          <View key={c.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <T variant="support">{c.reason}</T>
              {c.note ? (
                <T variant="support" muted>
                  Office: {c.note}
                </T>
              ) : null}
            </View>
            <Pill label={CORRECTION_TONE[c.status][0]} tone={CORRECTION_TONE[c.status][1]} />
            {c.status === "pending" ? <Button compact title="Withdraw" variant="ghost" disabled={!online} busy={busy === `w:${c.id}`} onPress={() => void run(`w:${c.id}`, () => withdraw({ companyId: ids.companyId, correctionId: c.id as Id<"timeCorrections"> }))} /> : null}
          </View>
        ))}
        {error ? <Notice tone="danger" title={error} /> : null}
        {open ? (
          <View style={{ gap: space.sm }}>
            <Divider />
            <T variant="card">Which time is wrong?</T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {t.entries.map((e) => (
                <Chip key={e.id} label={`${e.kind === "break" ? "Break" : "Work"} ${time(e.startedAt, timezone)}`} selected={entryId === e.id} onPress={() => pick(e)} />
              ))}
              <Chip label="Time that's missing" selected={entryId === null} onPress={() => pick(null)} />
            </View>
            {entryId === null ? (
              <View style={{ flexDirection: "row", gap: space.sm }}>
                <Chip label="Work" selected={kind === "work"} onPress={() => setKind("work")} />
                <Chip label="Break" selected={kind === "break"} onPress={() => setKind("break")} />
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <Field label="Right start (HH:MM)" value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" autoCorrect={false} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Right end (HH:MM)" value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" autoCorrect={false} />
              </View>
            </View>
            <Field label="Why" value={reason} onChangeText={setReason} />
            <Button title="Ask the office" onPress={() => void send()} busy={busy === "correction"} disabled={!online || reason.trim().length < 3} />
            <Button title="Cancel" variant="ghost" onPress={() => setOpen(false)} />
          </View>
        ) : (
          <Button
            title="Ask to fix a time"
            variant="ghost"
            icon="create-outline"
            onPress={() => {
              pick(t.entries[0] ?? null);
              setOpen(true);
            }}
          />
        )}
      </Card>
    </>
  );
}
