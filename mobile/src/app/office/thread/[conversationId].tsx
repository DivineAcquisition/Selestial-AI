/**
 * One text conversation (api.inbox.thread). Opening it marks it read for this person; sending uses api.inbox.send with
 * a client key, so a retry on a bad connection sends once. The server applies consent, quiet hours and the company's
 * texting rules to every message. Agent drafts open as decisions.
 */
import { useMutation, useQuery } from "convex/react";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Glass } from "../../../components/glass";
import { Bubble, Button, Composer, Docked, Notice, PageHeader, Pill, T } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { api, type Id } from "../../../lib/convex";
import { time } from "../../../lib/format";
import { useOffice } from "../../../lib/session";
import { space, useTheme } from "../../../lib/theme";

export { RouteError as ErrorBoundary } from "../../../components/RouteError";

export default function Thread() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const office = useOffice();
  const theme = useTheme();
  const companyId = office.companyId as Id<"companies">;
  const id = conversationId as Id<"smsConversations">;
  const thread = useQuery(api.inbox.thread, { companyId, conversationId: id });
  const markRead = useMutation(api.inbox.markRead);
  const send = useMutation(api.inbox.send);
  const [body, setBody] = useState("");
  const key = useRef<string | null>(null);
  const { busy, error, run } = useRun();
  const lastAt = thread?.items.at(-1)?.at;

  useEffect(() => {
    if (thread) void markRead({ companyId, conversationId: id });
  }, [thread?.conversationId, lastAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () =>
    run("send", async () => {
      key.current ??= Crypto.randomUUID();
      const result = await send({ companyId, conversationId: id, body: body.trim(), clientKey: key.current });
      key.current = null;
      setBody("");
      if (result.problem) throw { data: { message: result.problem } };
    });

  if (thread === null) return <Notice tone="danger" title="This conversation isn't available." />;
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: theme.color.canvas }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        <Docked
          dock={
            thread ? (
              thread.blocked ? (
                <Glass edge="top" style={{ padding: space.lg }}>
                  <Notice tone="warning" title={thread.blocked} />
                </Glass>
              ) : (
                <Composer label={`Text ${thread.firstName ?? thread.name}`} value={body} onChangeText={setBody} onSend={() => void submit()} busy={busy === "send"} disabled={!body.trim()} above={error ? <Notice tone="danger" title={error} /> : undefined} />
              )
            ) : null
          }
        >
          {(pad) => (
            <FlatList
              data={thread?.items ?? []}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: space.lg, paddingBottom: pad, gap: space.md }}
              ListHeaderComponent={
                thread ? (
                  <View style={{ gap: space.md, marginBottom: space.sm }}>
                    <PageHeader title={thread.name} lead={`${thread.ownerWords}${thread.optedOut ? " · opted out of texts" : ""}`} size="section" />
                    {thread.drafts.map((d) => (
                      <Button key={d.approvalId} title={`Review ${d.agent}'s draft`} variant="ai" icon="sparkles" onPress={() => router.push(`/office/approval/${d.approvalId}`)} />
                    ))}
                  </View>
                ) : (
                  <T muted>Loading…</T>
                )
              }
              renderItem={({ item }) =>
                item.kind === "note" ? (
                  <Bubble kind="note" sender={item.by} footer={<T variant="meta" faint>{time(item.at, office.timezone)}</T>}>
                    {item.body}
                  </Bubble>
                ) : (
                  <Bubble
                    kind={item.direction === "in" ? "incoming" : item.byKind === "member" ? (item.mine ? "mine" : "person") : "agent"}
                    sender={item.direction === "out" ? item.by : null}
                    footer={
                      <>
                        <T variant="meta" faint>
                          {time(item.at, office.timezone)}
                        </T>
                        {item.status ? <Pill label={item.status.label} tone={item.problem ? "danger" : "neutral"} /> : null}
                        {item.problem ? (
                          <T variant="support" color={theme.color.danger}>
                            {item.problem}
                          </T>
                        ) : null}
                      </>
                    }
                  >
                    {item.body}
                  </Bubble>
                )
              }
            />
          )}
        </Docked>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
