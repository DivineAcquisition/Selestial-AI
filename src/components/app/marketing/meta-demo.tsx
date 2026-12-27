"use client";

/**
 * The sandbox's Meta demo (docs/marketing/06-meta-demo.md). Shown only where the backend says it is a sandbox: the made-up Meta
 * answers from code, so nothing here can reach a real account, form or person.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields";

import { api } from "../../../../convex/_generated/api";

const SENDS = [
  { what: "test", label: "Send Meta's test lead" },
  { what: "new", label: "Someone fills in the form" },
  { what: "twice", label: "Meta sends the same lead again" },
  { what: "unpermitted", label: "Someone doesn't tick the box" },
] as const;

export function MetaDemo() {
  const { companyId, role } = useCompany();
  const state = useQuery(api.sandboxMeta.state, role === "owner" ? { companyId } : "skip");
  const connect = useMutation(api.sandboxMeta.connect);
  const send = useMutation(api.sandboxMeta.send);
  const progress = useMutation(api.sandboxMeta.progress);
  const reset = useMutation(api.sandboxMeta.reset);
  const { ask, element } = useConfirm();
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  if (!state) return null;
  const act = (work: () => Promise<unknown>, words: string) => void run(async () => { await work(); setSaid(words); });
  return (
    <section aria-labelledby="meta-demo" className="grid gap-3 rounded-2xl border border-dashed border-brand-500/50 bg-card p-4">
      <div>
        <h3 id="meta-demo" className="text-sm font-semibold text-strong">Sandbox: a simulated Meta</h3>
        <p className="text-sm text-muted-foreground">Made-up campaigns, forms and people. Nothing reaches Meta or anyone real.</p>
      </div>
      {state.refusals.map((line) => (
        <p key={line} className="text-sm text-strong">{line}</p>
      ))}
      {state.refusals.length ? null : !state.ready ? (
        <Button variant="outline" className="justify-self-start" loading={busy} onClick={() => act(() => connect({ companyId }), "Connected to the simulated Meta.")}>
          Connect the simulated Meta
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          {SENDS.map((s) => (
            <Button key={s.what} variant="outline" size="sm" className="max-sm:h-11" loading={busy} onClick={() => act(() => send({ companyId, what: s.what }), `${s.label}: sent.`)}>
              {s.label}
            </Button>
          ))}
          <Button variant="outline" size="sm" className="max-sm:h-11" loading={busy} onClick={() => act(() => progress({ companyId }), "Three leads now have visits: two paid, one partly refunded.")}>
            Book, clean and collect
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="max-sm:h-11"
            onClick={() => void ask({ title: "Remove the demo?", body: "Its simulated connections, campaigns, leads, people, visits and payments go. Nothing else does.", confirmLabel: "Remove the demo", tone: "danger", action: () => reset({ companyId }) }).then((ok) => (ok ? setSaid("Removed.") : undefined))}
          >
            Remove the demo
          </Button>
        </div>
      )}
      {said ? <p role="status" className="text-sm text-muted-foreground">{said}</p> : null}
      <FormError message={error} />
      {element}
    </section>
  );
}
