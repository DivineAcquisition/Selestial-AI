"use client";

/** Bringing people in: one by hand, many from a file, or by sending the application link. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { ActionMenu } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { SendApplicationDialog } from "@/components/app/recruiter-forms/send-dialog";
import { UserPlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { EmailInput } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

/** Every way to add applicants, behind one button: by hand, from a file, or by sending the application link. */
export function AddMenu({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  const { companyId, role } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, role === "office" ? "skip" : { companyId, status: "open" });
  const [sending, setSending] = useState(false);
  if (role === "office") return null;
  return (
    <>
      <ActionMenu
        label="Add applicants"
        className={buttonClasses({ variant: "outline", size: "lg" })}
        trigger={
          <span className="inline-flex items-center gap-2">
            <UserPlusIcon aria-hidden className="size-4.5" /> <span className="@max-lg/main:sr-only">Add applicants</span>
          </span>
        }
        actions={[
          { label: "Add one by hand", onSelect: onAdd },
          { label: "Import from a file", onSelect: onImport },
          { label: "Send the application link", onSelect: () => setSending(true) },
        ]}
      />
      <SendApplicationDialog open={sending} onClose={() => setSending(false)} roles={(needs ?? []).map((need) => ({ id: need._id, title: need.title }))} />
    </>
  );
}

export function AddApplicant({ onClose }: { onClose: () => void }) {
  const { companyId, role } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, { companyId, status: "open" });
  const add = useMutation(api.applications.addManually);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ needId: "", name: "", email: "", phone: "" });
  if (role === "office") return null;
  return (
    <form
      aria-label="Add an applicant"
      className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await add({ companyId, needId: form.needId as Id<"hiringNeeds">, name: form.name, email: form.email, phone: form.phone || undefined });
          onClose();
        });
      }}
    >
      <Select value={form.needId} onValueChange={(next) => setForm({ ...form, needId: next ?? "" })} options={[...(needs?.map((need) => ({ value: need._id, label: need.title })) ?? [])]} emptyLabel="Role…" placeholder="Role…" required aria-label="Role" searchable="auto" />
      <TextInput aria-label="Name" placeholder="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
      <EmailInput aria-label="Email" placeholder="Email" value={form.email} onChange={(text) => setForm({ ...form, email: text })} required />
      <TextInput aria-label="Phone" placeholder="Phone (optional)" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
      <Button type="submit" size="sm" variant="primary" loading={busy}>
        Add
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <FormError message={error} />
    </form>
  );
}
