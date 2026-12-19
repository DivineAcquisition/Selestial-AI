/**
 * The in-app notification center. Every notice is here whether or not a push reached the phone. Tapping one marks it
 * read and opens the record, which is read again through its own authorized query; nothing else happens.
 */
import { useConvex } from "convex/react";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Linking } from "react-native";

import { useNotices } from "../components/useNotices";
import { Button, Card, Empty, Heading, Notice, Row, Screen, Skeleton } from "../components/ui";
import { relative } from "../lib/format";
import { askPermission, permission, registerThisDevice, type PushPermission } from "../lib/push";
import { hrefFor, parseTarget } from "../lib/pushRoutes";
import { useMinute, useSession } from "../lib/session";

const KIND_ICON = { offer: "briefcase-outline", assignment_changed: "swap-horizontal-outline", urgent_issue: "alert-circle-outline", running_late: "time-outline", coverage_gap: "people-outline", approval: "checkmark-done-outline", evidence_request: "camera-outline", visit_submitted: "checkmark-circle-outline" } as const;

export default function Notifications() {
  const { data, markRead, markAll } = useNotices();
  const { active } = useSession();
  const client = useConvex();
  const now = useMinute();
  const [status, setStatus] = useState<PushPermission | null>(null);
  const [pushWords, setPushWords] = useState<string | null>(null);

  useEffect(() => {
    void permission().then(setStatus);
  }, []);

  const turnOn = async () => {
    const next = status === "denied" ? status : await askPermission();
    setStatus(next);
    if (next === "denied") {
      void Linking.openSettings();
      return;
    }
    if (active) {
      const result = await registerThisDevice(client, active);
      setPushWords(result.reason);
    }
  };

  return (
    <Screen edges={["top", "bottom"]}>
      <Heading action={<Button title="Done" variant="ghost" compact onPress={() => router.back()} />}>Notifications</Heading>
      {status && status !== "granted" ? (
        <Notice
          tone="accent"
          title={status === "denied" ? "Notifications are off for Selestial" : "Get offers and urgent issues on your lock screen"}
          body={status === "denied" ? "Turn them on in Settings. Everything still appears here." : "Lock-screen notices never show customer names, addresses or pay."}
          action={<Button title={status === "denied" ? "Open Settings" : "Turn on notifications"} onPress={() => void turnOn()} compact />}
        />
      ) : null}
      {pushWords ? <Notice title={pushWords} /> : null}
      {data === undefined ? (
        <Skeleton lines={4} />
      ) : data.notices.length === 0 ? (
        <Card>
          <Empty icon="notifications-outline" title="Nothing yet" body="Offers, changes to your visits, urgent issues and decisions show up here." />
        </Card>
      ) : (
        <>
          {data.unread > 0 ? <Button title={`Mark all ${data.unread} read`} variant="ghost" compact onPress={() => void markAll()} /> : null}
          <Card>
            {data.notices.map((notice) => {
              const target = parseTarget(notice.target);
              return (
                <Row
                  key={notice.id}
                  icon={KIND_ICON[notice.kind]}
                  title={notice.title}
                  subtitle={notice.body}
                  meta={`${notice.read ? "" : "● "}${relative(notice.at, now)}`}
                  onPress={() => {
                    if (!notice.read) void markRead(notice.id);
                    if (target) router.push(hrefFor(target) as never);
                  }}
                />
              );
            })}
          </Card>
        </>
      )}
    </Screen>
  );
}
