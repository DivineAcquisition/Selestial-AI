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

import { Button, Field, Notice, Pill, T } from "../../../components/ui";
import { useRun } from "../../../components/useRun";
import { api, type Id } from "../../../lib/convex";
import { time } from "../../../lib/format";
import { useOffice } from "../../../lib/session";
import { radius, space, useTheme } from "../../../lib/theme";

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
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: theme.color.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        <FlatList
          data={thread?.items ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: space.xl, gap: space.md }}
          ListHeaderComponent={
            thread ? (
              <View style={{ gap: space.sm, marginBottom: space.md }}>
                <T variant="title">{thread.name}</T>
                <T variant="meta" muted>
                  {thread.ownerWords}
                  {thread.optedOut ? " · opted out of texts" : ""}
                </T>
                {thread.drafts.map((d) => (
                  <Button key={d.approvalId} title={`Review ${d.agent}'s draft`} variant="secondary" icon="create-outline" onPress={() => router.push(`/office/approval/${d.approvalId}`)} />
                ))}
              </View>
            ) : (
              <T muted>Loading…</T>
            )
          }
          renderItem={({ item }) =>
            item.kind === "note" ? (
              <View style={{ backgroundColor: theme.color.warningSoft, borderRadius: radius.md, padding: space.md }}>
                <T variant="meta">
                  {item.by} · note · {time(item.at, office.timezone)}
                </T>
                <T>{item.body}</T>
              </View>
            ) : (
              <View style={{ alignSelf: item.direction === "out" ? "flex-end" : "flex-start", maxWidth: "85%", gap: 4 }}>
                <View style={{ backgroundColor: item.direction === "out" ? theme.color.accent : theme.color.surface, borderRadius: radius.lg, padding: space.md, borderWidth: item.direction === "out" ? 0 : 1, borderColor: theme.color.line }}>
                  <T color={item.direction === "out" ? theme.color.textOnAccent : undefined}>{item.body}</T>
                </View>
                <View style={{ flexDirection: "row", gap: space.sm, alignSelf: item.direction === "out" ? "flex-end" : "flex-start" }}>
                  <T variant="meta" muted>
                    {[item.by, time(item.at, office.timezone)].filter(Boolean).join(" · ")}
                  </T>
                  {item.status ? <Pill label={item.status.label} tone={item.problem ? "danger" : "neutral"} /> : null}
                </View>
                {item.problem ? (
                  <T variant="meta" color={theme.color.danger}>
                    {item.problem}
                  </T>
                ) : null}
              </View>
            )
          }
        />
        {thread ? (
          <View style={{ padding: space.lg, gap: space.sm, borderTopWidth: 1, borderColor: theme.color.line, backgroundColor: theme.color.surface }}>
            {error ? <Notice tone="danger" title={error} /> : null}
            {thread.blocked ? (
              <Notice tone="warning" title={thread.blocked} />
            ) : (
              <>
                <Field label={`Text ${thread.firstName ?? thread.name}`} value={body} onChangeText={setBody} multiline />
                <Button title="Send" icon="send" onPress={() => void submit()} busy={busy === "send"} disabled={!body.trim()} />
              </>
            )}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
