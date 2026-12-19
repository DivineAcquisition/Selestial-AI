/**
 * Choosing the company and role to open. The list is the server's (api.mobile.contexts); a role picked here grants
 * nothing. Switching drops the phone's push registration and any queued field work for the one being left.
 */
import { router } from "expo-router";

import { Button, Card, Empty, Notice, Row, Screen, T } from "../components/ui";
import { useSession, contextKey, type MobileContext } from "../lib/session";

const ROLE = { owner: "Owner", manager: "Manager", office: "Office" } as const;

function describe(ctx: MobileContext): string {
  if (ctx.kind === "cleaner") return ctx.ended ? "My Work · engagement ended" : "My Work · your visits and pay";
  const flags = [ROLE[ctx.role], ctx.closing ? "closing" : null, ctx.locked ? "billing paused" : null].filter(Boolean);
  return flags.join(" · ");
}

export default function Choose() {
  const { contexts, active, choose, signOut, name, email, lost } = useSession();
  const pick = async (ctx: MobileContext) => {
    await choose(ctx);
    if (router.canGoBack()) router.back();
  };
  return (
    <Screen edges={["top", "bottom"]}>
      <T variant="display" accessibilityRole="header">
        {active ? "Switch" : "Where to?"}
      </T>
      <T muted>{[name, email].filter(Boolean).join(" · ")}</T>
      {lost ? <Notice tone="warning" title={lost} body="Anything this phone was holding for it has been removed." /> : null}
      {contexts.length === 0 ? (
        <Card>
          <Empty
            icon="key-outline"
            title="Nothing to open yet"
            body="This sign-in isn't a member of a company and isn't connected to My Work. If a company sent you a portal link, connect it here."
            action={<Button title="Connect My Work" onPress={() => router.push("/connect")} compact />}
          />
        </Card>
      ) : (
        <Card>
          {contexts.map((ctx) => (
            <Row
              key={contextKey(ctx)}
              icon={ctx.kind === "cleaner" ? "sparkles-outline" : "business-outline"}
              title={ctx.company}
              subtitle={describe(ctx)}
              meta={active && contextKey(active) === contextKey(ctx) ? "Open" : null}
              onPress={() => void pick(ctx)}
            />
          ))}
        </Card>
      )}
      {contexts.length > 0 ? <Button title="Connect another My Work link" variant="ghost" onPress={() => router.push("/connect")} /> : null}
      <Button title="Sign out" variant="secondary" icon="log-out-outline" onPress={() => void signOut()} />
    </Screen>
  );
}
