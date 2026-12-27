"use client";

/** Which of a client's contacts may open the facility portal, for which sites, and what they see there. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { useCopy } from "@/lib/app/clipboard";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Card, day } from "./bits";

type Data = Extract<NonNullable<FunctionReturnType<typeof api.commercialPortal.forClient>>, { allowed: true }>;
type Grant = Data["grants"][number];
type Can = Grant["can"];
const SECTIONS: { key: keyof Can; label: string; hint: string; owner?: true }[] = [
  { key: "schedule", label: "Visits", hint: "Coming visits, and the tasks done on past ones" },
  { key: "reports", label: "Reports", hint: "Monthly reports you already sent this client" },
  { key: "requests", label: "Requests", hint: "Ask for something, report an issue, ask about extra work" },
  { key: "agreements", label: "Agreements", hint: "Signed agreements that cover only their sites", owner: true },
  { key: "invoices", label: "Invoices", hint: "Issued invoices for only their sites", owner: true },
];
const DAYS = [30, 90, 180, 365].map((days) => ({ value: String(days), label: days === 365 ? "A year" : `${days} days` }));

function Access({ data, grant, onDone }: { data: Data; grant: Grant | null; onDone: () => void }) {
  const { companyId } = useCompany();
  const give = useMutation(api.commercialPortal.give);
  const change = useMutation(api.commercialPortal.change);
  const { busy, error, run } = useRun();
  const [contact, setContact] = useState<string>(grant?.contactId ?? "");
  const [sites, setSites] = useState<string[]>(grant?.siteIds ?? []);
  const [can, setCan] = useState<Can>(grant?.can ?? { schedule: true, reports: true, requests: true, agreements: false, invoices: false });
  const [days, setDays] = useState(grant ? "" : "180");
  const only = data.contacts.find((row) => row.id === contact)?.onlySites ?? [];
  const allowed = data.sites.filter((site) => !only.length || only.includes(site.id));
  const chosen = sites.filter((id) => allowed.some((site) => site.id === id)) as Id<"properties">[];
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          if (grant) await change({ companyId, grantId: grant.id, revision: grant.revision, propertyIds: chosen, can, days: days ? Number(days) : null });
          else await give({ companyId, contactId: contact as Id<"clientContacts">, propertyIds: chosen, can, days: Number(days) });
          onDone();
        });
      }}
    >
      {grant ? null : (
        <Field label="Who">
          <Select value={contact} onValueChange={(next) => setContact(next ?? "")} options={data.contacts.map((row) => ({ value: row.id as string, label: row.name }))} />
        </Field>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-strong">Only these sites</legend>
        {allowed.map((site) => (
          <label key={site.id} className="flex min-h-8 items-center gap-2 text-sm">
            <Checkbox checked={sites.includes(site.id)} onCheckedChange={(on) => setSites(on ? [...sites, site.id] : sites.filter((id) => id !== site.id))} /> {site.name}
          </label>
        ))}
        <p className="text-xs text-muted-foreground">A site added later isn&apos;t included until you choose it here.</p>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-strong">What they see</legend>
        {SECTIONS.map((section) => (
          <label key={section.key} className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={can[section.key]} disabled={section.owner && !data.owner && !can[section.key]} onCheckedChange={(on) => setCan({ ...can, [section.key]: on })} />
            <span>
              {section.label}
              <span className="block text-xs text-muted-foreground">
                {section.hint}
                {section.owner && !data.owner ? ". Only the Owner can share this" : ""}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label={grant ? "Keep it open for" : "Open for"}>
        <Select value={days} onValueChange={(next) => setDays(next ?? "")} placeholder={grant ? "No change" : undefined} emptyLabel={grant ? "No change" : undefined} options={DAYS} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} disabled={!chosen.length || (!grant && !contact)} className="w-full sm:w-fit">
        {grant ? "Save" : "Give access"}
      </Button>
    </form>
  );
}

function LinkOut({ grant, onDone }: { grant: Grant; onDone: () => void }) {
  const { companyId } = useCompany();
  const link = useMutation(api.commercialPortal.link);
  const { busy, error, run } = useRun();
  const [url, setUrl] = useState<string | null>(null);
  const { state, copy } = useCopy();
  const take = (fresh: boolean) => void run(async () => setUrl(await link({ companyId, grantId: grant.id, revision: grant.revision, fresh })));
  return (
    <div className="grid gap-4">
      <p className="text-sm">Anyone who has this link can open what {grant.name} sees. Send it to them yourself. If it goes to the wrong person, make a new one: the old one stops working at once.</p>
      {url ? (
        <>
          <Field label={`${grant.name}'s private link`}>
            <TextInput readOnly value={url} onFocus={(event) => event.target.select()} />
          </Field>
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => void copy(url)}>
              Copy the link
            </Button>
            <Button variant="ghost" onClick={onDone}>
              Close
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy. Select the link and copy it." : ""}
            </span>
          </span>
        </>
      ) : (
        <span className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy} onClick={() => take(false)}>
            Show the link
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => take(true)}>
            Make a new link
          </Button>
        </span>
      )}
      <FormError message={error} />
    </div>
  );
}

/** The card on a commercial client's page. Nothing at all until the portal is released. */
export function PortalAccess({ customerId }: { customerId: Id<"customers"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useQuery(api.commercialPortal.forClient, { companyId, customerId, asOf: Math.floor(now / 3_600_000) * 3_600_000 });
  const end = useMutation(api.commercialPortal.end);
  const { busy, error, run } = useRun();
  const [dialog, setDialog] = useState<{ kind: "give" } | { kind: "change" | "link" | "end"; grant: Grant } | null>(null);
  if (!data?.allowed) return null;
  const close = () => setDialog(null);
  const live = data.grants.filter((grant) => grant.state !== "ended");
  return (
    <Card
      title="Client portal"
      action={
        data.contacts.length && data.sites.length ? (
          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "give" })}>
            Give access
          </Button>
        ) : null
      }
    >
      {!data.linksReady ? <p className="mb-2 text-sm text-warning-foreground">Private links aren&apos;t set up on this deployment yet, so nobody can open the portal.</p> : null}
      {live.length ? (
        <ul className="grid gap-3 text-sm">
          {live.map((grant) => (
            <li key={grant.id} className="grid gap-2 rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-strong">{grant.name}</p>
                  <p className="text-xs text-muted-foreground">{grant.sites.join(", ")}</p>
                  <p className="text-xs text-muted-foreground">
                    {SECTIONS.filter((section) => grant.can[section.key])
                      .map((section) => section.label)
                      .join(", ")}
                  </p>
                </div>
                <Badge size="sm" variant={grant.state === "open" ? "success" : "warning"}>
                  {grant.state === "open" ? `Open until ${day(grant.expiresAt, timezone)}` : "Expired"}
                </Badge>
              </div>
              <span className="flex flex-wrap gap-1.5">
                {grant.state === "open" ? (
                  <Button size="sm" variant="outline" aria-label={`Get ${grant.name}'s link`} onClick={() => setDialog({ kind: "link", grant })}>
                    Get the link
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" aria-label={`Change what ${grant.name} sees`} onClick={() => setDialog({ kind: "change", grant })}>
                  Change
                </Button>
                <Button size="sm" variant="ghost" aria-label={`End ${grant.name}'s access`} onClick={() => setDialog({ kind: "end", grant })}>
                  End access
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{data.contacts.length ? "Nobody at this client has access." : "Add a contact first, with an email or phone."}</p>
      )}
      <Modal open={dialog !== null} onClose={close} title={dialog?.kind === "give" ? "Give a contact access" : dialog?.kind === "link" ? "Private link" : dialog?.kind === "end" ? `End ${dialog.grant.name}'s access` : dialog ? `What ${dialog.grant.name} sees` : ""} description={dialog?.kind === "give" ? "They see only the sites and sections you choose. Nothing is sent to them." : undefined}>
        {dialog?.kind === "give" ? <Access data={data} grant={null} onDone={close} /> : null}
        {dialog?.kind === "change" ? <Access data={data} grant={dialog.grant} onDone={close} /> : null}
        {dialog?.kind === "link" ? <LinkOut grant={dialog.grant} onDone={close} /> : null}
        {dialog?.kind === "end" ? (
          <div className="grid gap-4">
            <p className="text-sm">The link stops working at once, wherever it was forwarded. What they asked for stays in Care.</p>
            <FormError message={error} />
            <Button variant="destructive" loading={busy} className="w-full sm:w-fit" onClick={() => void run(async () => (await end({ companyId, grantId: dialog.grant.id }), close()))}>
              End access
            </Button>
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
