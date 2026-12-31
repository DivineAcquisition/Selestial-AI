/**
 * Choosing the company and role to open. The list is the server's (api.mobile.contexts); a role picked here grants
 * nothing. Switching drops the phone's push registration and any queued field work for the one being left.
 */
import { router } from "expo-router";

import { Avatar, Button, Card, Empty, Notice, PageHeader, Pill, Row, Screen } from "../components/ui";
import { useSession, contextKey, type MobileContext } from "../lib/session";

const ROLE = { owner: "Owner", manager: "Manager", office: "Office" } as const;

function describe(ctx: MobileContext): string {
  if (ctx.kind === "cleaner") return ctx.ended ? "My Work · engagement ended" : "My Work · your visits and pay";
  const flags = [ROLE[ctx.role], ctx.closing ? "closing" : null, ctx.locked ? "billing paused" : null].filter(Boolean);
  return flags.join(" · ");
}

export default function Choose() {
  const { contexts, webOnly, active, choose, signOut, name, email, lost } = useSession();
  const pick = async (ctx: MobileContext) => {
    await choose(ctx);
    if (router.canGoBack()) router.back();
  };
  return (
    <Screen edges={["top", "bottom"]}>
      <PageHeader title={active ? "Switch" : "Where to?"} lead={[name, email].filter(Boolean).join(" · ")} />
      {lost ? <Notice tone="warning" title={lost} body="Anything this phone was holding for it has been removed." /> : null}
      {webOnly.length > 0 ? <Notice title={`You're a Supervisor at ${webOnly.join(", ")}`} body="Shifts, inspections and supplies are in Selestial on the web. The app doesn't have them yet." /> : null}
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
        <Card list>
          {contexts.map((ctx) => (
            <Row
              key={contextKey(ctx)}
              leading={<Avatar name={ctx.company} size={36} tone={active && contextKey(active) === contextKey(ctx) ? "brand" : "neutral"} />}
              title={ctx.company}
              subtitle={describe(ctx)}
              right={active && contextKey(active) === contextKey(ctx) ? <Pill label="Open" tone="accent" /> : undefined}
              onPress={() => void pick(ctx)}
            />
          ))}
        </Card>
      )}
      {contexts.length > 0 ? <Button title="Connect another My Work link" variant="ghost" onPress={() => router.push("/connect")} /> : null}
      <Button title="Sign out" variant="ghost" icon="log-out-outline" onPress={() => void signOut()} />
    </Screen>
  );
}
