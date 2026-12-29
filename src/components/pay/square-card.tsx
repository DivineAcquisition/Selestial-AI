"use client";

/**
 * Square's own card form, drawn by Square's script on the page (docs/finance/payment-protection.md, "Square"). The number is typed
 * into Square's frame and never reaches Selestial: pressing the button gives a one-time token, and the backend asks Square with it.
 * Nothing is said to be paid or saved because the form answered. The page waits for what Selestial read from Square.
 */
import { useEffect, useRef, useState } from "react";

export type SquareFormView = { applicationId: string; locationId: string; sandbox: boolean };
export type Buyer = { givenName?: string; familyName?: string; email?: string; postalCode?: string };
export type CardLook = { button: string; muted: string; bad: string };

type TokenResult = { status: string; token?: string; errors?: { message?: string }[] };
type SquareCardElement = { attach: (element: HTMLElement) => Promise<void>; destroy: () => Promise<unknown> | void; tokenize: (details: object) => Promise<TokenResult> };
type SquareSdk = { payments: (applicationId: string, locationId: string) => { card: (options?: object) => Promise<SquareCardElement> } };

const scripts = new Map<string, Promise<SquareSdk | null>>();
/** Square's script, once. A load that failed is forgotten, so trying again really tries. */
function squareScript(sandbox: boolean): Promise<SquareSdk | null> {
  const src = `https://${sandbox ? "sandbox." : ""}web.squarecdn.com/v1/square.js`;
  const known = scripts.get(src);
  if (known) return known;
  const loading = new Promise<SquareSdk | null>((resolve) => {
    const found = () => (window as unknown as { Square?: SquareSdk }).Square ?? null;
    if (found()) return resolve(found());
    const tag = document.createElement("script");
    tag.src = src;
    tag.async = true;
    tag.onload = () => resolve(found());
    tag.onerror = () => {
      tag.remove();
      resolve(null);
    };
    document.head.appendChild(tag);
  });
  scripts.set(src, loading);
  void loading.then((sdk) => (sdk ? null : scripts.delete(src)));
  return loading;
}

/** `amountCents`: paid with this card now, and the card kept. 0: only kept. */
export function SquareCard({ form, label, look, amountCents, buyer, problem, working, onSource }: {
  form: SquareFormView;
  label: string;
  look: CardLook;
  amountCents: number;
  buyer?: Buyer;
  problem: string | null;
  /** Square is being asked about the card that was typed. */
  working: boolean;
  onSource: (source: string) => Promise<{ ok: true } | { ok: false; why: string }>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const card = useRef<SquareCardElement | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "blocked" | "refused">("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { applicationId, locationId, sandbox } = form;
  useEffect(() => {
    let live = true;
    let made: SquareCardElement | null = null;
    void (async () => {
      const sdk = await squareScript(sandbox);
      if (!live) return;
      if (!sdk) return setState("blocked");
      try {
        made = await sdk.payments(applicationId, locationId).card({ style: { input: { fontSize: "16px" } } });
        // Left, or drawn again, while Square was answering: this one is nobody's.
        if (!live || !box.current) return void made.destroy();
        await made.attach(box.current);
        if (!live) return void made.destroy();
        card.current = made;
        setState("ready");
      } catch {
        if (live) setState("refused");
      }
    })();
    return () => {
      live = false;
      card.current = null;
      void made?.destroy();
    };
  }, [applicationId, locationId, sandbox]);
  if (state === "blocked") return <p role="alert" className={look.bad}>The card form couldn&apos;t load. Nothing was charged. A browser extension or a weak connection can block it. Reload the page to try again.</p>;
  if (state === "refused") return <p role="alert" className={look.bad}>The card form isn&apos;t working right now. Nothing was charged. Square refused to open it, which the company has to fix. Please contact them.</p>;
  const waiting = busy || working;
  return (
    <form
      className="space-y-3"
      aria-busy={waiting || state !== "ready"}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!card.current || waiting) return;
        setBusy(true);
        setError(null);
        const answer = await card.current
          .tokenize({ intent: amountCents > 0 ? "CHARGE_AND_STORE" : "STORE", ...(amountCents > 0 ? { amount: (amountCents / 100).toFixed(2) } : {}), currencyCode: "USD", customerInitiated: true, sellerKeyedIn: false, billingContact: { ...buyer, countryCode: "US" } })
          .catch((): TokenResult => ({ status: "ERROR" }));
        if (answer.status !== "OK" || !answer.token) setError(answer.errors?.[0]?.message ?? "Check the card's details and try again. Nothing was charged.");
        else {
          const told = await onSource(answer.token);
          if (!told.ok) setError(told.why);
        }
        setBusy(false);
      }}
    >
      {/* Square draws its own border, and its hint below it. A box of ours around that would only take width from the fields on a phone. */}
      <div className="min-h-[6.5rem]">
        {state === "loading" ? <p role="status" className={look.muted}>Loading Square&apos;s secure card form…</p> : null}
        <div ref={box} data-square-card />
      </div>
      {!waiting && (error || problem) ? <p role="alert" className={look.bad}>{error ?? problem}</p> : null}
      <button type="submit" disabled={state !== "ready" || waiting} className={look.button}>
        {waiting ? "Checking with your bank…" : label}
      </button>
    </form>
  );
}
