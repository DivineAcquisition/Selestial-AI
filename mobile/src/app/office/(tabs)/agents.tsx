/**
 * Agents: the agents this company's plan and this person's access include (api.agentChat.agents), what they're doing,
 * the decisions waiting on this person, and their own conversations. Asking opens a chat; nothing here calls a model
 * until the person sends a message.
 */
import { useQuery } from "convex/react";
import { router } from "expo-router";
import { Text, View } from "react-native";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { Aura, AuraButton, GlassPanel, onAura, PulseDot, Rise } from "../../../components/glass";
import { Avatar, Card, Empty, Heading, Pill, Row, Skeleton } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { relative } from "../../../lib/format";
import { openRef } from "../../../lib/refs";
import { useMinute, useOffice } from "../../../lib/session";
import { space, type } from "../../../lib/theme";

const ACTIVITY = { working: ["Working", "accent"], waiting: ["Waiting on you", "warning"], idle: ["Ready", "neutral"] } as const;

export default function Agents() {
  const office = useOffice();
  const now = useMinute();
  const companyId = office.companyId as Id<"companies">;
  const agents = useQuery(api.agentChat.agents, { companyId });
  const threads = useQuery(api.agentChat.threads, { companyId });
  const decisions = useQuery(api.overview.decisions, { companyId, asOf: now });
  const approvals = (decisions ?? []).filter((d) => d.ref.kind === "approval");

  return (
    <TabScreen>
      <TabHeader title="Agents" lead="What your agents are doing, and what they need from you." />
      <Rise>
        <Aura>
          <Text style={[type.metaStrong, { color: onAura.eyebrow, letterSpacing: 1.6, textTransform: "uppercase" }]}>Selestial</Text>
          <View style={{ gap: space.xs }}>
            <Text style={[type.section, { color: onAura.title }]} accessibilityRole="header">
              Ask Selestial
            </Text>
            <Text style={[type.support, { color: onAura.lead }]}>{"Ask about today's visits, coverage, a customer, or what needs doing. Anything consequential comes to you as a decision first."}</Text>
          </View>
          {agents && agents.length > 0 ? <AgentTally working={agents.filter((a) => a.available && a.activity === "working").length} waiting={agents.filter((a) => a.available && a.activity === "waiting").length} ready={agents.filter((a) => a.available && a.activity === "idle").length} /> : null}
          <AuraButton title="Start a chat" onPress={() => router.push("/office/chat")} accessibilityHint="Opens a conversation. Nothing is sent until you send a message." />
        </Aura>
      </Rise>

      <Heading count={approvals.length}>Waiting for your decision</Heading>
      {decisions === undefined ? (
        <Skeleton lines={1} />
      ) : approvals.length === 0 ? (
        <Card>
          <Empty icon="checkmark-done-outline" title="No proposals waiting" />
        </Card>
      ) : (
        <Card list>
          {approvals.map((d) => (
            <Row key={d.ref.id} icon="hand-left-outline" iconTone="accent" title={d.title} subtitle={`${d.agentName} · ${d.recommended ?? d.situation}`} meta={relative(d.deadline, now)} onPress={() => openRef(d.ref)} />
          ))}
        </Card>
      )}

      <Heading>Your agents</Heading>
      {agents === undefined ? (
        <Skeleton lines={3} />
      ) : agents.length === 0 ? (
        <Card>
          <Empty icon="sparkles-outline" title="No agents for your access" body="The Owner chooses which agents each person can use." />
        </Card>
      ) : (
        <Card list>
          {agents.map((a) => {
            const [label, tone] = ACTIVITY[a.activity];
            return (
              <Row
                key={a.agent}
                leading={<Avatar name={a.name} size={36} tone={a.available ? "brand" : "neutral"} />}
                title={a.name}
                subtitle={a.available ? a.responsibility : (a.why ?? "Not available on this plan.")}
                right={<Pill label={a.available ? label : "Off"} tone={a.available ? tone : "neutral"} live={a.available && a.activity === "working"} />}
                onPress={a.available ? () => router.push({ pathname: "/office/chat", params: { agent: a.agent } }) : undefined}
              />
            );
          })}
        </Card>
      )}

      <Heading>Recent conversations</Heading>
      {threads === undefined ? (
        <Skeleton lines={1} />
      ) : threads.length === 0 ? (
        <Card>
          <Empty icon="chatbubbles-outline" title="No conversations yet" body="Ask an agent something and it shows up here." />
        </Card>
      ) : (
        <Card list>
          {threads.slice(0, 10).map((t) => (
            <Row key={t.id} icon="chatbubble-ellipses-outline" iconTone="accent" unread={t.unread} title={t.title} subtitle={t.preview} meta={relative(t.lastAt, now)} onPress={() => router.push({ pathname: "/office/chat", params: { agent: t.agent, threadId: t.id } })} />
          ))}
        </Card>
      )}
    </TabScreen>
  );
}

/** What the agents are doing right now, on a glass panel: the same counts as the list below, in words. */
function AgentTally({ working, waiting, ready }: { working: number; waiting: number; ready: number }) {
  const parts = [
    { n: working, word: "working", dot: "#b39eff", live: true },
    { n: waiting, word: "waiting on you", dot: "#f0b45c", live: false },
    { n: ready, word: "ready", dot: "rgba(255, 255, 255, 0.45)", live: false },
  ].filter((part) => part.n > 0);
  if (parts.length === 0) return null;
  return (
    <GlassPanel style={{ flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, rowGap: space.xs }}>
      {parts.map((part) => (
        <View key={part.word} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <PulseDot color={part.dot} live={part.live} />
          <Text style={[type.supportStrong, { color: onAura.title }]}>
            {part.n} {part.word}
          </Text>
        </View>
      ))}
    </GlassPanel>
  );
}
