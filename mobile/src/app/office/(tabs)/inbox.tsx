/** Inbox: the company's text conversations, from the same read as the web inbox (api.inbox.overview). */
import { useQuery } from "convex/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView } from "react-native";

import { AppHeader } from "../../../components/AppHeader";
import { Card, Chip, Empty, Notice, Row, Screen, Skeleton, T } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { relative } from "../../../lib/format";
import { useMinute, useOffice } from "../../../lib/session";
import { space } from "../../../lib/theme";

const PRIMARY = ["needs_you", "mine", "all", "agents", "done"] as const;

export default function Inbox() {
  const office = useOffice();
  const now = useMinute();
  const data = useQuery(api.inbox.overview, { companyId: office.companyId as Id<"companies"> });
  const [view, setView] = useState<string>("needs_you");
  const views = useMemo(() => (data?.views ?? []).filter((v) => (PRIMARY as readonly string[]).includes(v.view)), [data]);
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => (r.views as string[]).includes(view)).sort((a, b) => b.lastAt - a.lastAt), [data, view]);

  return (
    <Screen>
      <AppHeader />
      <T variant="display" accessibilityRole="header">
        Inbox
      </T>
      {data === undefined ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {views.map((v) => (
              <Chip key={v.view} label={`${v.label}${data.counts[v.view] ? ` ${data.counts[v.view]}` : ""}`} selected={v.view === view} onPress={() => setView(v.view)} />
            ))}
          </ScrollView>
          {rows.length === 0 ? (
            <Card>
              <Empty icon="chatbubbles-outline" title="Nothing here" body={view === "needs_you" ? "Conversations waiting on a person show up here." : "No conversations in this view."} />
            </Card>
          ) : (
            <Card>
              {rows.map((r) => (
                <Row
                  key={r.conversationId}
                  icon={r.unread ? "ellipse" : r.drafts ? "create-outline" : "chatbubble-outline"}
                  title={r.name}
                  subtitle={[r.preview ? `${r.preview.direction === "out" ? "You: " : ""}${r.preview.text}` : null, r.drafts ? `${r.drafts} draft${r.drafts === 1 ? "" : "s"} to review` : null, r.blocked].filter(Boolean).join("\n") || r.ownerWords}
                  meta={relative(r.lastAt, now)}
                  onPress={() => router.push(`/office/thread/${r.conversationId}`)}
                />
              ))}
            </Card>
          )}
        </>
      )}
      {data && !data.ai.available && data.ai.why ? <Notice title={data.ai.why} /> : null}
    </Screen>
  );
}
