/**
 * Ask Selestial: a conversation with one agent (api.agentChat). Sending starts the agent's work on the server; the
 * agent proposes anything consequential as an approval, which the person decides here or on the Decision screen.
 * Stop ends the run and withdraws what it proposed. Each message carries a client key, so a retry never sends twice.
 */
import { useMutation, useQuery } from "convex/react";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button, Chip, Field, Notice, Pill, T } from "../../components/ui";
import { useRun } from "../../components/useRun";
import { api, type Id } from "../../lib/convex";
import { time } from "../../lib/format";
import { useOffice } from "../../lib/session";
import { radius, space, useTheme } from "../../lib/theme";

type Agent = "sales" | "recruiter" | "dispatch" | "retention" | "quality" | "customer-care" | "marketing" | "prospector";

export default function Chat() {
  const params = useLocalSearchParams<{ agent?: string; threadId?: string }>();
  const office = useOffice();
  const theme = useTheme();
  const companyId = office.companyId as Id<"companies">;
  const agents = useQuery(api.agentChat.agents, { companyId });
  const available = useMemo(() => (agents ?? []).filter((a) => a.available), [agents]);
  const [picked, setAgent] = useState<Agent | null>((params.agent as Agent | undefined) ?? null);
  const agent: Agent | null = picked ?? ((available.find((a) => a.agent === "dispatch") ?? available[0])?.agent as Agent | undefined) ?? null;
  const [threadId, setThreadId] = useState<string | null>(params.threadId ?? null);
  const thread = useQuery(api.agentChat.thread, threadId ? { companyId, threadId } : "skip");
  const send = useMutation(api.agentChat.send);
  const stop = useMutation(api.agentChat.stop);
  const read = useMutation(api.agentChat.read);
  const [text, setText] = useState("");
  const pendingKey = useRef<string | null>(null);
  const { busy, error, run } = useRun();

  const lastAt = thread?.messages.at(-1)?.createdAt;
  useEffect(() => {
    if (thread && lastAt) void read({ companyId, threadId: thread.id });
  }, [thread?.id, lastAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeRun = thread?.messages.map((m) => m.run).filter(Boolean).at(-1);
  const working = activeRun && (activeRun.status === "queued" || activeRun.status === "running");

  const submit = () =>
    run("send", async () => {
      if (!agent || !text.trim()) return;
      pendingKey.current ??= Crypto.randomUUID();
      const result = await send({ companyId, agent, text: text.trim(), threadId: (thread?.id ?? undefined) as Id<"agentThreads"> | undefined, clientKey: pendingKey.current });
      pendingKey.current = null;
      setText("");
      setThreadId(result.threadId);
    });

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: theme.color.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        {!threadId ? (
          <View style={{ padding: space.xl, gap: space.md }}>
            <T muted>Who should answer?</T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {available.map((a) => (
                <Chip key={a.agent} label={a.name} selected={a.agent === agent} onPress={() => setAgent(a.agent)} />
              ))}
            </View>
            {agents && available.length === 0 ? <Notice tone="warning" title="No agents are available to you right now." /> : null}
          </View>
        ) : null}
        <FlatList
          data={thread?.messages ?? []}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: space.xl, gap: space.md }}
          ListEmptyComponent={threadId && thread === undefined ? <T muted>Loading…</T> : <T muted>Ask about today&apos;s visits, coverage, a customer, or what needs doing.</T>}
          renderItem={({ item }) => (
            <View style={{ alignSelf: item.role === "user" ? "flex-end" : "flex-start", maxWidth: "88%", gap: space.xs }}>
              <View style={{ backgroundColor: item.role === "user" ? theme.color.accent : theme.color.surface, borderRadius: radius.lg, padding: space.md, borderWidth: item.role === "user" ? 0 : 1, borderColor: theme.color.line }}>
                <T color={item.role === "user" ? theme.color.textOnAccent : undefined}>{item.text}</T>
              </View>
              {item.run?.steps
                .filter((s) => s.approval)
                .map((s) => (
                  <Button key={s.id} title={`${s.approval!.status === "pending" ? "Decide: " : ""}${s.approval!.summary}`} variant="secondary" compact onPress={() => router.push(`/office/approval/${s.approval!.id}`)} />
                ))}
              {item.run && item.run.status !== "done" ? <Pill label={item.run.status.replace(/_/g, " ")} tone={item.run.status === "failed" ? "danger" : "accent"} /> : null}
              <T variant="meta" muted>
                {time(item.createdAt, office.timezone)}
              </T>
            </View>
          )}
        />
        <View style={{ padding: space.lg, gap: space.sm, borderTopWidth: 1, borderColor: theme.color.line, backgroundColor: theme.color.surface }}>
          {error ? <Notice tone="danger" title={error} /> : null}
          {thread && !thread.available ? <Notice tone="warning" title={thread.why ?? "This agent isn't available right now."} /> : null}
          <Field label="Message" value={text} onChangeText={setText} multiline placeholder={agent ? `Ask ${available.find((a) => a.agent === agent)?.name ?? "the agent"}…` : "Message"} />
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {working && thread ? <Button title="Stop" variant="danger" icon="stop-circle-outline" busy={busy === "stop"} onPress={() => void run("stop", () => stop({ companyId, threadId: thread.id }))} /> : null}
            <View style={{ flex: 1 }}>
              <Button title="Send" icon="send" onPress={() => void submit()} busy={busy === "send"} disabled={!agent || !text.trim()} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
