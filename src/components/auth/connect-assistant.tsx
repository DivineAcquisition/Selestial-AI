"use client";

import { OAuthConsent } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Notice, QuietButton, SubmitButton } from "@/components/auth/fields";
import { AuthShell, useEvents, type TraceStep } from "@/components/auth/shell";
import { CheckboxRow, RadioGroup } from "@/components/ui/selection";
import { AFTER_SIGN_IN } from "@/lib/auth/routes";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Choices = FunctionReturnType<typeof api.mcpAccess.connectChoices>;
type Scope = Choices["choices"][number]["scope"];

const LOOK = {
  variables: { colorPrimary: "#6838ef", colorForeground: "#211a35", borderRadius: "0.75rem", fontFamily: "inherit" },
  elements: { rootBox: { width: "100%" }, cardBox: { width: "100%", boxShadow: "none", border: "none" }, card: { padding: "2px", boxShadow: "none", background: "transparent" } },
} as const;

/**
 * Where a person lets an assistant into Selestial (docs/mcp/00-architecture.md). Two steps, both theirs: which company and
 * what the assistant may do, which Selestial keeps and checks on every call; then approving the sign-in itself, in the
 * sign-in service's own form shown here. Saving the first opens nothing without the second.
 */
export function ConnectAssistant() {
  const router = useRouter();
  const clientId = useSearchParams().get("client_id") ?? "";
  const { isAuthenticated } = useConvexAuth();
  const data = useQuery(api.mcpAccess.connectChoices, isAuthenticated ? { clientId } : "skip");
  const { events, note } = useEvents();
  const [saved, setSaved] = useState<{ company: string; words: string[] } | null>(null);
  const name = data?.assistant?.name ?? "the assistant";
  const open = data?.companies.some((row) => row.why === null) ?? false;
  const steps: TraceStep[] = [
    { key: "choose", label: "Choose what it may see", detail: "One company, and only what you tick.", state: data === undefined ? "active" : saved ? "done" : open && data.assistant ? "needs_you" : "failed" },
    { key: "approve", label: "Approve the sign-in", detail: "Nothing is shared until you do.", state: saved ? "needs_you" : "todo" },
    { key: "back", label: `Go back to ${name}`, detail: "You can disconnect it any time in Settings › Assistants.", state: "todo" },
  ];
  const shell = (title: string, lead: React.ReactNode, body: React.ReactNode) => (
    <AuthShell eyebrow="Connect an assistant" title={title} lead={lead} steps={steps} events={events}>
      {body}
    </AuthShell>
  );
  const home = <QuietButton onClick={() => router.push(AFTER_SIGN_IN)}>Go to my workspace</QuietButton>;

  if (data === undefined) return shell("One moment", null, <p role="status" className="text-sm text-muted-foreground">Checking which companies you can connect.</p>);
  if (!data.assistant) return shell("This assistant can’t be connected", "Selestial connects only to assistants it has checked. Nothing was shared. If you didn’t start this yourself, close the page.", home);
  if (!open)
    return shell(
      `${name} can’t be connected yet`,
      "Nothing was shared.",
      <div className="grid gap-3">
        {data.companies.length ? data.companies.map((row) => <Notice key={row.companyId} tone="info" title={row.name}>{row.why}</Notice>) : <Notice tone="info">Only an Owner or a Manager can connect an assistant.</Notice>}
        {home}
      </div>,
    );
  if (!saved)
    return shell(
      `Let ${name} use Selestial`,
      `${name}, ${data.assistant.where}, wants to see your company’s records. Choose what it may do.`,
      <Choose
        data={data}
        clientId={clientId}
        onSaved={(company, words) => {
          note(`Chose ${company}`);
          setSaved({ company, words });
        }}
      />,
    );
  return shell(
    "Approve the sign-in",
    `Last step. Approving lets ${name} do this at ${saved.company}, as you:`,
    <div className="grid gap-4">
      <ul className="grid list-disc gap-1 pl-5 text-sm text-[#211a35]">
        {saved.words.map((words) => (
          <li key={words}>{words}</li>
        ))}
      </ul>
      <OAuthConsent appearance={LOOK} fallback={<p role="status" className="text-sm text-muted-foreground">Opening the approval.</p>} />
      <QuietButton onClick={() => setSaved(null)}>Change what I chose</QuietButton>
    </div>,
  );
}

function Choose({ data, clientId, onSaved }: { data: Choices; clientId: string; onSaved: (company: string, words: string[]) => void }) {
  const connect = useMutation(api.mcpAccess.connect);
  const free = data.companies.filter((row) => row.why === null);
  const [companyId, setCompanyId] = useState<string>(free[0]?.companyId ?? "");
  // Read-only to begin with: saving drafts is its own choice.
  const [scopes, setScopes] = useState<Scope[]>(data.choices.filter((row) => !row.writes).map((row) => row.scope));
  const { busy, error, run } = useRun();
  const company = free.find((row) => row.companyId === companyId);
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!company) return;
        void run(async () => {
          await connect({ companyId: company.companyId as Id<"companies">, clientId, scopes });
          onSaved(company.name, data.choices.filter((row) => scopes.includes(row.scope)).map((row) => row.words));
        });
      }}
    >
      {data.companies.length > 1 ? (
        <div className="grid gap-1.5">
          <p id="connect-company" className="text-sm font-medium text-[#211a35]">
            Company
          </p>
          <RadioGroup aria-labelledby="connect-company" value={companyId} onValueChange={(next) => setCompanyId(next)} options={data.companies.map((row) => ({ value: row.companyId as string, label: row.name, ...(row.why ? { description: row.why, disabled: true } : {}) }))} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Company: <span className="font-medium text-[#211a35]">{company?.name}</span>
        </p>
      )}
      <fieldset className="grid gap-2">
        <legend className="pb-1.5 text-sm font-medium text-[#211a35]">What it may do</legend>
        {data.choices.map((row) => (
          <CheckboxRow key={row.scope} density="compact" checked={scopes.includes(row.scope)} onCheckedChange={(on) => setScopes(on ? [...scopes, row.scope] : scopes.filter((scope) => scope !== row.scope))} title={row.words} />
        ))}
      </fieldset>
      <p className="text-xs leading-relaxed text-muted-foreground">It acts as you. It can’t send a message, charge anyone, book or change a visit, or approve anything. What you ask for is sent to the assistant and handled under its provider’s terms.</p>
      <FormError message={error} />
      <SubmitButton busy={busy} busyLabel="Saving" disabled={!company || scopes.length === 0}>
        Continue
      </SubmitButton>
    </form>
  );
}
