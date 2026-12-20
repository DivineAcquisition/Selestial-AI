/**
 * Profile: contact details on file, onboarding progress, and the way to the web for steps that involve signatures,
 * tax or pay details (never done inside the app). Switching company and signing out live here too.
 */
import { useQuery } from "convex/react";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { Avatar, Button, Card, Heading, Notice, Pill, Row, Skeleton, T, type Tone } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { phone } from "../../../lib/format";
import { askPermission, permission, type PushPermission } from "../../../lib/push";
import { useCleaner, useMinute, useSession } from "../../../lib/session";
import { space } from "../../../lib/theme";
import { openWeb, webAvailable } from "../../../lib/web";

const STATUS: Record<string, [string, Tone]> = { onboarding: ["Getting set up", "info"], ready: ["Ready for work", "success"], paused: ["Paused", "warning"], suspended: ["Suspended", "danger"], ended: ["Ended", "neutral"] };

export default function Profile() {
  const cleaner = useCleaner();
  const session = useSession();
  const now = useMinute();
  const data = useQuery(api.myWork.profile, { companyId: cleaner.companyId as Id<"companies">, asOf: now });
  const [push, setPush] = useState<PushPermission | null>(null);
  useEffect(() => {
    void permission().then(setPush);
  }, []);
  const web = webAvailable();
  const openMyWork = () => void openWeb(`/work/${cleaner.companyId}`);

  return (
    <TabScreen>
      <TabHeader title="Profile" />
      {data === undefined ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <Avatar name={data.name} size={48} tone="brand" />
              <View style={{ flex: 1, gap: space.xxs }}>
                <T variant="section">{data.name}</T>
                <T variant="support" muted>
                  {{ employee: "Employee", contractor: "Contractor", subcontractor: "Subcontractor" }[data.engagement]} · {data.company}
                </T>
              </View>
              <Pill label={STATUS[data.status][0]} tone={STATUS[data.status][1]} />
            </View>
          </Card>
          <Card list>
            <Row icon="mail-outline" title={data.email ?? "No email on file"} subtitle="Email" />
            <Row icon="call-outline" title={data.phone ? phone(data.phone) : "No phone on file"} subtitle="Phone" />
          </Card>
          <T variant="support" faint>
            To change these, ask the office or update them in My Work on the web.
          </T>

          {data.journey ? (
            <>
              <Heading action={data.journey.total ? <Pill label={`${data.journey.finished} of ${data.journey.total} done`} tone={data.journey.finished === data.journey.total ? "success" : "neutral"} /> : undefined}>Getting set up</Heading>
              <Card>
                <View style={{ gap: space.xs }}>
                  <T variant="card">{data.journey.title}</T>
                  <T variant="support" muted>
                    {data.journey.body}
                  </T>
                </View>
                {data.journey.steps.map((s) => (
                  <Row
                    key={s.id}
                    icon={s.state === "done" ? "checkmark-circle" : s.locked ? "lock-closed-outline" : "ellipse-outline"}
                    iconTone={s.state === "done" ? "success" : "neutral"}
                    title={`${s.number}. ${s.title}`}
                    subtitle={[s.stateWords, s.changes ? `Changes asked: ${s.changes}` : null, s.blocksWork ? "Needed before you can work" : null].filter(Boolean).join("\n")}
                    onPress={web && !s.locked ? openMyWork : undefined}
                  />
                ))}
                {web ? <Button title="Finish steps on the web" icon="open-outline" variant="outline" onPress={openMyWork} accessibilityHint="Opens My Work in the browser" /> : null}
              </Card>
            </>
          ) : null}

          {data.safetyPhone ? (
            <Card list>
              <Row icon="shield-checkmark-outline" title="Safety line" subtitle={phone(data.safetyPhone)} onPress={() => void Linking.openURL(`tel:${data.safetyPhone}`)} />
            </Card>
          ) : null}
        </>
      )}

      <Heading>This phone</Heading>
      <Card>
        {push === "granted" ? (
          <Row icon="notifications-outline" title="Notifications are on" subtitle="Offers and changes to your visits" />
        ) : push === "denied" ? (
          <Row icon="notifications-off-outline" title="Notifications are off" subtitle="Turn them on in the phone's Settings" onPress={() => void Linking.openSettings()} />
        ) : push ? (
          <Button title="Turn on notifications" icon="notifications-outline" variant="outline" onPress={() => void askPermission().then(setPush)} />
        ) : null}
        {session.contexts.length > 1 ? <Button title="Switch company or role" icon="swap-horizontal" variant="outline" onPress={() => router.push("/choose")} /> : null}
        <Button title="Sign out" icon="log-out-outline" variant="ghost" onPress={() => void session.signOut()} />
      </Card>
      {cleaner.ended ? <Notice title="Your work with this company has ended" /> : null}
    </TabScreen>
  );
}
