"use client";

/**
 * Editing a client. Each save names the revision it was opened at: if someone saved in between, the save
 * is refused with a plain explanation and nothing is overwritten.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Notice } from "@/components/app/services/shared";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { ContactRow, PropertyRow } from "./parts";
import { Checkbox, RadioGroup, Select } from "@/components/ui/selection";
import { useConfirm } from "@/components/ui/fields/confirm";
import { EmailInput, PhoneInput } from "@/components/ui/fields";

type Profile = NonNullable<ReturnType<typeof useQuery<typeof api.clients.profile>>>;

function Actions({ busy, label, onCancel, danger }: { busy: boolean; label: string; onCancel: () => void; danger?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant={danger ? "destructive" : "primary"} loading={busy}>
        {label}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export function EditClientForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const { companyId } = useCompany();
  const update = useMutation(api.clients.update);
  const overview = useQuery(api.clients.overview, { companyId });
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({
    name: profile.name,
    type: profile.type,
    kind: profile.kind,
    preferences: profile.preferences ?? "",
    channel: profile.communication.preferredChannel ?? "",
    bestTime: profile.communication.bestTime ?? "",
    language: profile.communication.language ?? "",
    privateNotes: profile.privateNotes ?? "",
    owner: profile.owner?.id ?? "",
  });
  const setField = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setField(key, event.target.value);
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await update({
            companyId,
            customerId: profile.id,
            expectedRevision: profile.revision,
            name: form.name,
            type: form.type,
            kind: form.kind,
            preferences: form.preferences,
            communication: { preferredChannel: (form.channel || null) as "sms" | null, bestTime: form.bestTime, language: form.language },
            ...(profile.canManage ? { privateNotes: form.privateNotes } : {}),
            accountOwnerId: form.owner ? (form.owner as Id<"members">) : null,
          });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={form.type === "business" ? "Business name" : "Name"}>
          <TextInput value={form.name} onChange={set("name")} required maxLength={160} />
        </Field>
        <Field label="Kind of client">
          <Select value={form.type} onValueChange={(next) => setField("type", next ?? "")} options={[{ value: "person", label: "A person or household" }, { value: "business", label: "A business" }]} />
        </Field>
        <Field label="What you clean">
          <Select value={form.kind} onValueChange={(next) => setField("kind", next ?? "")} options={[{ value: "home", label: "Homes" }, { value: "short_term_rental", label: "Short-term rentals" }, { value: "commercial", label: "Commercial or office" }, { value: "property_manager", label: "Property management" }]} />
        </Field>
        <Field label="Who looks after them" hint="Someone on your team.">
          <Select value={form.owner} onValueChange={(next) => setField("owner", next ?? "")} options={[...(overview?.owners?.map((o) => ({ value: o.id, label: o.name })) ?? [])]} emptyLabel="Nobody yet" placeholder="Nobody yet" searchable="auto" />
        </Field>
      </div>
      <Field label="What they like" hint="Every crew sees this with their visits.">
        <TextArea value={form.preferences} onChange={set("preferences")} rows={3} maxLength={2000} />
      </Field>
      <fieldset className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium text-strong">How to reach them</legend>
        <Field label="Prefers">
          <Select value={form.channel} onValueChange={(next) => setField("channel", next ?? "")} options={[{ value: "sms", label: "Text" }, { value: "email", label: "Email" }, { value: "phone", label: "Phone call" }]} emptyLabel="No preference" placeholder="No preference" />
        </Field>
        <Field label="Best time">
          <TextInput value={form.bestTime} onChange={set("bestTime")} maxLength={120} placeholder="Weekday mornings" />
        </Field>
        <Field label="Language">
          <TextInput value={form.language} onChange={set("language")} maxLength={60} />
        </Field>
        <p className="text-xs text-muted-foreground sm:col-span-3">This guides your team. Whether a text or email may be sent depends on what they agreed to, which is kept apart.</p>
      </fieldset>
      {profile.canManage ? (
        <Field label="Private notes" hint="Owners and Managers only. Cleaners, the client, search and agents never see it.">
          <TextArea value={form.privateNotes} onChange={set("privateNotes")} rows={3} maxLength={4000} />
        </Field>
      ) : null}
      <FormError message={error} />
      <Actions busy={busy} label="Save" onCancel={onDone} />
    </form>
  );
}

const RELATIONSHIP_NAMES: Record<string, string> = { prospect: "Not a client yet", active: "Active client", paused: "On a break", former: "No longer a client" };
const RELATIONSHIP_HELP: Record<string, string> = {
  prospect: "They become one when a visit is booked.",
  active: "They have work with you.",
  paused: "Still a client, taking a break. Their plan and visits aren't changed by this; pause the plan on its own.",
  former: "Kept with their history.",
};

export function RelationshipForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const { companyId } = useCompany();
  const set = useMutation(api.clients.setRelationship);
  const { busy, error, run } = useRun();
  const options = profile.canManage ? (["prospect", "active", "paused", "former"] as const) : profile.relationship === "prospect" ? (["prospect", "active"] as const) : ([profile.relationship] as const);
  const [value, setValue] = useState<string>(profile.relationship === "prospect" ? "active" : profile.relationship);
  const [note, setNote] = useState("");
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await set({ companyId, customerId: profile.id, expectedRevision: profile.revision, relationship: value as "active", note: note || undefined });
          onDone();
        });
      }}
    >
      <RadioGroup aria-label="Where they are with you" value={value} onValueChange={setValue} options={options.map((option) => ({ value: option, label: RELATIONSHIP_NAMES[option], description: RELATIONSHIP_HELP[option] }))} />
      {!profile.canManage && profile.relationship !== "prospect" ? <p className="text-sm text-muted-foreground">Only an Owner or Manager can change this.</p> : null}
      <Field label="Note (optional)">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="Why, in a few words" />
      </Field>
      <FormError message={error} />
      <Actions busy={busy} label="Save" onCancel={onDone} />
    </form>
  );
}

const ROLES = [
  { id: "primary", label: "Primary contact", detail: "Their email and phone are the client's." },
  { id: "billing", label: "Billing contact", detail: "Receives invoices and receipts." },
  { id: "signer", label: "Signer", detail: "Signs agreements for the client." },
  { id: "site", label: "Site contact", detail: "Meets the crew at a property." },
] as const;

export function ContactForm({ customerId, contact, properties, onDone }: { customerId: Id<"customers">; contact: ContactRow | null; properties: PropertyRow[]; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.clients.saveContact);
  const remove = useMutation(api.clients.removeContact);
  const { busy, error, run } = useRun();
  const { ask, element: confirmDialog } = useConfirm();
  const [form, setForm] = useState({ name: contact?.name ?? "", title: contact?.title ?? "", email: contact?.email ?? "", phone: contact?.phone ?? "" });
  const [roles, setRoles] = useState<string[]>(contact?.roles ?? []);
  const [sites, setSites] = useState<string[]>(contact?.propertyIds ?? []);
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));
  // The main contact's number is the one texts go to. A yes to texts is for one number, so a new one ends it.
  const consent = useQuery(api.consent.forRecipient, roles.includes("primary") ? { companyId, recipient: { kind: "customer", id: customerId } } : "skip");
  const digits = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-10);
  const endsTexts = Boolean(consent?.recipient.phone && digits(form.phone) !== digits(consent.recipient.phone) && consent.permissions.some((row) => row.channel === "sms" && row.status === "granted"));
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, customerId, ...(contact ? { contactId: contact.id } : {}), name: form.name, title: form.title || undefined, email: form.email || undefined, phone: form.phone || undefined, roles: roles as "primary"[], propertyIds: roles.includes("site") ? (sites as Id<"properties">[]) : [] });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <TextInput value={form.name} onChange={set("name")} required maxLength={160} />
        </Field>
        <Field label="Title (optional)">
          <TextInput value={form.title} onChange={set("title")} maxLength={80} />
        </Field>
        <Field label="Email">
          <EmailInput value={form.email} onChange={(text) => set("email")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} />
        </Field>
        <Field label="Phone">
          <PhoneInput value={form.phone} onChange={(text) => set("phone")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} />
        </Field>
      </div>
      {endsTexts ? (
        <Notice tone="warning" title="They'll need to agree to texts again">
          They agreed to texts on their old number. Once you save, texts to them stop until they agree on the new one. Only record a new yes if they gave you one.
        </Notice>
      ) : null}
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-medium text-strong">Roles</legend>
        {ROLES.map((role) => (
          <label key={role.id} className="flex cursor-pointer items-start gap-2 rounded-xl border border-border px-3 py-2 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-500/[0.06]">
            <Checkbox checked={roles.includes(role.id)} onCheckedChange={(checked) => setRoles((current) => (checked ? [...current, role.id] : current.filter((r) => r !== role.id)))} className="mt-1" />
            <span>
              <span className="block font-medium text-strong">{role.label}</span>
              <span className="block text-xs text-muted-foreground">{role.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {roles.includes("site") && properties.length > 1 ? (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium text-strong">Site contact for</legend>
          {properties
            .filter((p) => p.status === "active")
            .map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm text-strong">
                <Checkbox checked={sites.includes(p.id)} onCheckedChange={(checked) => setSites((current) => (checked ? [...current, p.id] : current.filter((id) => id !== p.id)))} />
                {p.name}
              </label>
            ))}
          <p className="text-xs text-muted-foreground">None ticked: every property.</p>
        </fieldset>
      ) : null}
      <FormError message={error} />
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Actions busy={busy} label={contact ? "Save contact" : "Add contact"} onCancel={onDone} />
        {contact && !contact.roles.includes("primary") ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() =>
              void ask({
                title: `Remove ${contact.name} from this client?`,
                body: "They are taken off this client's contacts.",
                confirmLabel: "Remove contact",
                cancelLabel: "Keep contact",
                tone: "danger",
                action: async () => {
                  await remove({ companyId, contactId: contact.id as Id<"clientContacts"> });
                  onDone();
                },
              })
            }>
            Remove contact
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** Archiving shows what still depends on the client first. Visits and plans are never cancelled by it. */
export function ArchiveForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const { companyId } = useCompany();
  const preview = useQuery(api.clients.archivePreview, { companyId, customerId: profile.id });
  const archive = useMutation(api.clients.archive);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  if (!preview) return <p data-loading className="text-sm text-muted-foreground">Checking what depends on this client…</p>;
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await archive({ companyId, customerId: profile.id, expectedRevision: profile.revision, reason });
          onDone();
        });
      }}
    >
      {preview.blockers.length ? (
        <div role="alert" className="rounded-2xl border border-brand-500/25 bg-brand-500/[.06] px-4 py-3 text-sm dark:bg-brand-500/15">
          <p className="font-semibold text-strong">Not yet: something is still to come</p>
          <ul className="mt-1 grid gap-0.5 text-strong">
            {preview.blockers.map((b) => (
              <li key={b}>• {b}</li>
            ))}
          </ul>
          <p className="mt-1 text-muted-foreground">Putting someone away never cancels a visit or ends a plan, so nothing stops without someone deciding it.</p>
        </div>
      ) : null}
      <ul className="grid gap-0.5 text-sm text-muted-foreground">
        {preview.notes.map((n) => (
          <li key={n}>• {n}</li>
        ))}
      </ul>
      <Field label="Why">
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} disabled={preview.blockers.length > 0} />
      </Field>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" loading={busy} disabled={preview.blockers.length > 0}>
          Put them away
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
