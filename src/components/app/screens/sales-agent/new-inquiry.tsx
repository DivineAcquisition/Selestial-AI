"use client";

/**
 * A person adds an inquiry by hand: a call that came in, a referral, someone who walked up. It becomes
 * the same opportunity a form or a text would. Sales may only write to the person if the member says
 * how they agreed to be contacted; otherwise the opportunity waits on a person.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { Modal } from "@/components/app/modal";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { clientKey } from "@/lib/app/finance";

import { api } from "../../../../../convex/_generated/api";
import { EmailInput, PhoneInput } from "@/components/ui/fields";

type Kind = "residential" | "commercial" | "short_term_rental";
const CONSENT = [
  { value: "", label: "Not recorded (Sales will not message them)" },
  { value: "verbal", label: "They said so, in person or on a call" },
  { value: "paper_form", label: "They signed a paper form" },
  { value: "staff", label: "They asked a team member to follow up" },
] as const;

function InquiryForm({ onDone }: { onDone: (id: string) => void }) {
  const { companyId } = useCompany();
  const playbook = useQuery(api.salesInquiries.playbook, { companyId });
  const create = useMutation(api.salesInquiries.create);
  const { busy, error, run, setError } = useRun();
  const [key] = useState(() => clientKey());
  const [form, setForm] = useState({ name: "", phone: "", email: "", kind: "residential" as Kind, serviceKey: "", inquiry: "", channel: "sms" as "sms" | "email", consent: "" as (typeof CONSENT)[number]["value"], consentNote: "" });
  const set = <K extends keyof typeof form>(name: K, value: (typeof form)[K]) => setForm((before) => ({ ...before, [name]: value }));
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          if (!form.phone.trim() && !form.email.trim()) return setError("Add a phone number or an email address so there is a way to reply.");
          if (form.consent && form.consentNote.trim().length < 3) return setError("Say in a few words how they agreed, for the record.");
          const channel = form.channel === "sms" && !form.phone.trim() ? "email" : form.channel === "email" && !form.email.trim() ? "sms" : form.channel;
          const result = await create({
            companyId,
            name: form.name,
            ...(form.phone.trim() ? { phone: form.phone } : {}),
            ...(form.email.trim() ? { email: form.email } : {}),
            kind: form.kind,
            ...(form.serviceKey ? { serviceKey: form.serviceKey } : {}),
            inquiry: form.inquiry,
            channel,
            ...(form.consent ? { consent: { source: form.consent, note: form.consentNote } } : {}),
            clientKey: key,
          });
          onDone(result.opportunityId);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2">
          <TextInput required value={form.name} onChange={(event) => set("name", event.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone">
          <PhoneInput value={form.phone} onChange={(text) => set("phone", text)} autoComplete="off" />
        </Field>
        <Field label="Email">
          <EmailInput value={form.email} onChange={(text) => set("email", text)} autoComplete="off" />
        </Field>
        <Field label="Kind of work">
          <Select value={form.kind} onValueChange={(next) => set("kind", (next ?? "") as Kind)} options={[{ value: "residential", label: "Home" }, { value: "commercial", label: "Commercial" }, { value: "short_term_rental", label: "Short-term rental" }]} />
        </Field>
        <Field label="Service" hint={playbook && playbook.services.length === 0 ? "No service is published yet." : undefined}>
          <Select value={form.serviceKey} onValueChange={(next) => set("serviceKey", next ?? "")} options={[...((playbook?.services ?? [])?.map((service) => ({ value: service.key, label: service.name })) ?? [])]} emptyLabel="Not sure yet" placeholder="Not sure yet" searchable="auto" />
        </Field>
      </div>
      <Field label="What they asked for">
        <TextArea required value={form.inquiry} onChange={(event) => set("inquiry", event.target.value)} rows={3} placeholder="In their words, as far as you remember them" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Reply by">
          <Select value={form.channel} onValueChange={(next) => set("channel", (next ?? "") as "sms" | "email")} options={[{ value: "sms", label: "Text" }, { value: "email", label: "Email" }]} />
        </Field>
        <Field label="How they agreed to be contacted">
          <Select value={form.consent} onValueChange={(next) => set("consent", (next ?? "") as typeof form.consent)} options={CONSENT.map((row) => ({ value: row.value, label: row.label }))} />
        </Field>
      </div>
      {form.consent ? (
        <Field label="In a few words, what they said" hint="Kept as the record of their permission.">
          <TextInput value={form.consentNote} onChange={(event) => set("consentNote", event.target.value)} placeholder="Asked us to text her a price on the call today" />
        </Field>
      ) : (
        <p className="text-xs text-muted-foreground">Without a record of how they agreed, the inquiry is filed and waits on you. A phone number or an address alone is not permission to message someone.</p>
      )}
      <FormError message={error} />
      <div>
        <Button type="submit" variant="primary" loading={busy}>
          Add the inquiry
        </Button>
      </div>
    </form>
  );
}

export function NewInquiryButton({ onCreated }: { onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add an inquiry
      </Button>
      <NewInquiryDialog open={open} onClose={() => setOpen(false)} onCreated={onCreated} />
    </>
  );
}

/** The same form, for a page that opens it from its own "Add" menu. */
export function NewInquiryDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add an inquiry" description="For a request that reached you outside Selestial. Texts to your business number and form submissions are filed automatically.">
      <InquiryForm
        onDone={(id) => {
          onClose();
          onCreated(id);
        }}
      />
    </Modal>
  );
}
