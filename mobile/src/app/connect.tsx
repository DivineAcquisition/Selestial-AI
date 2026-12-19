/**
 * Connecting My Work: the cleaner's own sign-in is bound to their record in a company, with the portal link the office
 * sent as the key and a verified email (or a recent code from the portal page) as the proof, exactly as on the web.
 * The token is read once, kept in memory and removed from the navigation history straight away.
 */
import * as Clipboard from "expo-clipboard";
import { useMutation } from "convex/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { Button, Field, Notice, Screen, T } from "../components/ui";
import { useRun } from "../components/useRun";
import { api } from "../lib/convex";
import { portalToken } from "../lib/portalLink";
import { useSession } from "../lib/session";

export default function Connect() {
  const params = useLocalSearchParams<{ t?: string }>();
  // Read once from the route, then kept only in this screen's memory.
  const [fromLink] = useState(() => Boolean(params.t));
  const [linkToken, setLinkToken] = useState(() => (params.t ? portalToken(params.t) : null));
  const [pastedToken, setPastedToken] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [connectedTo, setConnectedTo] = useState<string | null>(null);
  const connect = useMutation(api.myWork.connect);
  const { contexts, choose, email } = useSession();
  const { busy, error, setError, run } = useRun();
  const token = fromLink ? linkToken : pastedToken;
  const linkProblem = fromLink && !linkToken && !connectedTo ? "This link can't be used to connect My Work. Ask the office for a new one." : null;

  // Clear the token from the route straight away, so it is not in history or a restored navigation state.
  useEffect(() => {
    if (params.t) router.setParams({ t: undefined });
  }, [params.t]);

  // Once the server lists the new My Work context, open it.
  useEffect(() => {
    if (!connectedTo) return;
    const ctx = contexts.find((row) => row.kind === "cleaner" && row.companyId === connectedTo);
    if (ctx) void choose(ctx);
  }, [connectedTo, contexts, choose]);

  const takePasted = (value: string) => {
    const parsed = portalToken(value);
    setPasted(value);
    setPastedToken(parsed);
    if (value && !parsed) setError("That doesn't look like a portal link. Copy the whole link from the text or email.");
    else setError(null);
  };

  const submit = () =>
    run("connect", async () => {
      if (!token) return;
      const result = await connect({ token });
      setLinkToken(null);
      setPastedToken(null);
      setPasted("");
      setConnectedTo(result.companyId);
    });

  return (
    <Screen edges={["top", "bottom"]}>
      <T variant="display" accessibilityRole="header">
        Connect My Work
      </T>
      <T muted>Use the portal link your company sent you. Your sign-in ({email ?? "this account"}) must use the same email the company has for you, or confirm a code on the portal page first.</T>
      {connectedTo ? <Notice tone="success" title="Connected" body="Opening My Work…" /> : null}
      {error || linkProblem ? <Notice tone="danger" title={(error ?? linkProblem)!} /> : null}
      {!fromLink && !connectedTo ? (
        <>
          <Field label="Portal link" value={pasted} onChangeText={takePasted} autoCapitalize="none" autoCorrect={false} placeholder="https://…/c/portal/…" />
          <Button
            title="Paste from clipboard"
            variant="secondary"
            icon="clipboard-outline"
            onPress={() =>
              void Clipboard.getStringAsync().then((value) => {
                takePasted(value);
              })
            }
          />
        </>
      ) : null}
      {!connectedTo ? <Button title="Connect" onPress={() => void submit()} busy={busy === "connect"} disabled={!token} /> : null}
      <Button title="Back" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace("/choose"))} />
    </Screen>
  );
}
