"use client";

/**
 * Bringing in an agreement, or a record, that already exists. The file is kept as it was sent, checked, and then a person says
 * what it is: nothing is called an agreement, or signed, until they do.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { Answer, FOCUS, IconTile, plainText, TRACE, WHITE } from "@/components/app/agreements/look";
import { SmallPaper } from "@/components/app/agreements/paper";
import { Notice } from "@/components/app/agreements/shared";
import type { Catalog } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { FileText, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { agreementTypeOptions, Checkbox, cleanerOption, customerOption, SearchableSelect, Select } from "@/components/ui/selection";
import { agreementPath, AGREEMENTS_ROOT } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const refuse = (message: string) => Object.assign(new Error(message), { data: { message } });

export function BringOneIn({ catalog }: { catalog: Catalog }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const getUrl = useMutation(api.agreementFiles.uploadUrl);
  const register = useMutation(api.agreementFiles.register);
  const finalize = useMutation(api.agreementFiles.finalize);
  const { busy, error, run } = useRun();
  const [fileId, setFileId] = useState<Id<"agreementFiles"> | null>(null);
  const status = useQuery(api.agreementFiles.status, fileId ? { companyId, fileId } : "skip");
  const input = useRef<HTMLInputElement>(null);
  const prefill = useSearchParams().get("customer") ?? "";
  const [over, setOver] = useState(false);
  const [form, setForm] = useState({ classification: "agreement", docType: "", supportingKind: "other_record", expiresOn: "", customerId: prefill, workerId: "", signedElsewhere: false, signedOn: "", signers: "", how: "" });
  const customers = useQuery(api.customers.list, { companyId });
  const cleaners = useQuery(api.cleaners.list, { companyId });
  const guess = status?.suggestion;
  const [guessedFor, setGuessedFor] = useState<string | null>(null);
  if (guess && fileId && guessedFor !== fileId) {
    setGuessedFor(fileId);
    setForm((current) => ({ ...current, classification: guess.classification === "supporting" ? "supporting" : "agreement", docType: current.docType || guess.docType || "", supportingKind: guess.supportingKind ?? current.supportingKind }));
  }
  const set = (key: keyof typeof form, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const canVerify = catalog.capabilities.includes("approve");
  const agreement = form.classification === "agreement";

  const upload = (file: File) =>
    void run(async () => {
      const url = await getUrl({ companyId });
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!response.ok) throw refuse("The upload did not go through. Try again.");
      const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
      setFileId(await register({ companyId, storageId, name: file.name }));
    });
  const file = () =>
    void run(async () => {
      const links = [...(form.customerId ? [{ table: "customers" as const, id: form.customerId }] : []), ...(form.workerId ? [{ table: "cleaners" as const, id: form.workerId }] : [])];
      const done = await finalize({
        companyId,
        fileId: fileId!,
        classification: form.classification as "agreement" | "supporting",
        docType: agreement ? form.docType || undefined : undefined,
        supportingKind: agreement ? undefined : form.supportingKind,
        expiresOn: form.expiresOn || undefined,
        links,
        externallySigned: agreement && form.signedElsewhere ? { signedOn: form.signedOn || undefined, signers: form.signers.split(/[,;\n]+/).map((name) => name.trim()).filter(Boolean), note: form.how } : undefined,
      });
      router.push(done.agreementId ? agreementPath(done.agreementId) : `${AGREEMENTS_ROOT}/all`);
    });

  const refused = status?.extraction.state === "rejected";
  const checking = fileId !== null && !refused && !status?.ready;
  const picker = <input ref={input} type="file" accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg" className="sr-only" aria-label="Choose a file" onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) upload(chosen); event.target.value = ""; }} />;

  if (!fileId || !status?.ready)
    return (
      <div className="grid gap-5">
        <Answer title="Bring one in." back={{ href: `${AGREEMENTS_ROOT}/new`, label: "Back" }} />
        {picker}
        <button
          type="button"
          disabled={busy || checking}
          onClick={() => input.current?.click()}
          onDragOver={(event) => (event.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            const dropped = event.dataTransfer.files[0];
            if (dropped) upload(dropped);
          }}
          className={cn("grid min-h-80 w-full place-items-center content-center gap-4 rounded-3xl border-2 border-dashed border-[#a78bfa] p-6 text-center transition-colors motion-reduce:transition-none", FOCUS, over ? "bg-brand-500/10" : "bg-white/60 hover:bg-white dark:bg-white/[.04] dark:hover:bg-white/[.07]")}
        >
          <SmallPaper over="or Word, or a photo" figure="PDF" tilt={-4} />
          <span className="text-xl font-semibold tracking-[-0.035em] text-strong">{busy ? "Sending it…" : checking ? "Checking it…" : refused ? "Choose another file" : "Choose a file"}</span>
          <span className="text-sm text-muted-foreground">Kept exactly as you send it, up to 15 MB</span>
        </button>
        <p role="status" className="sr-only">{checking ? "Checking the file" : ""}</p>
        {refused ? <Notice tone="error">{status?.extraction.note ?? "This file was not accepted."} It was removed.</Notice> : null}
        <FormError message={error} />
        <p className={plainText}>Selestial does not scan files for viruses, and it never opens or runs them. Only bring in files you trust.</p>
      </div>
    );

  return (
    <div className="grid max-w-3xl gap-5">
      <Answer title="What is this?" back={{ href: `${AGREEMENTS_ROOT}/new`, label: "Back" }} />
      {picker}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-semibold break-all text-strong">{status.name}</span>
        <button type="button" className="min-h-8 font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300" onClick={() => input.current?.click()}>
          Choose a different file
        </button>
      </div>
      <Notice tone={status.extraction.state === "read" ? "info" : "warning"}>{status.extraction.state === "read" ? "Selestial read the words from the file." : status.extraction.note}</Notice>
      <div role="group" aria-label="What is this?" className="grid gap-3 sm:grid-cols-2">
        {[
          { id: "agreement", icon: FileText, title: "An agreement", detail: "Someone signs it" },
          { id: "supporting", icon: ShieldCheck, title: "A record", detail: "Insurance, a license, an official form" },
        ].map((option) => {
          const on = form.classification === option.id;
          return (
            <button key={option.id} type="button" aria-pressed={on} onClick={() => set("classification", option.id)} className={cn("flex items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left", WHITE, FOCUS, on && TRACE)}>
              <IconTile icon={option.icon} />
              <span>
                <span className="block font-semibold tracking-[-0.02em] text-strong">{option.title}</span>
                <span className="block text-sm text-muted-foreground">{option.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className={cn("grid gap-4 rounded-3xl p-5", WHITE)}>
        {agreement ? (
          <Field label="What kind" hint={guess ? `Our guess: ${guess.reasons.join(" ")} You decide.` : undefined}>
            <SearchableSelect value={form.docType} onValueChange={(next) => set("docType", next ?? "")} options={agreementTypeOptions(catalog.types.filter((type) => type.canDraft))} placeholder="Search the kinds" />
          </Field>
        ) : (
          <>
            <Field label="What kind" hint={guess ? `Our guess: ${guess.reasons.join(" ")} You decide.` : undefined}>
              <Select value={form.supportingKind} onValueChange={(next) => set("supportingKind", next ?? "")} options={catalog.supportingKinds.map((kind) => ({ value: kind.key, label: kind.label }))} searchable="auto" />
            </Field>
            <Field label="Runs out" hint="Leave blank if it doesn't.">
              <TextInput type="date" value={form.expiresOn} onChange={(event) => set("expiresOn", event.target.value)} />
            </Field>
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Which client">
            <SearchableSelect value={form.customerId} onValueChange={(next) => set("customerId", next ?? "")} options={(customers ?? []).map(customerOption)} loading={customers === undefined} placeholder="None" />
          </Field>
          <Field label="Which cleaner">
            <SearchableSelect value={form.workerId} onValueChange={(next) => set("workerId", next ?? "")} options={(cleaners ?? []).map(cleanerOption)} loading={cleaners === undefined} placeholder="None" />
          </Field>
        </div>
        {agreement && canVerify ? (
          <div className="grid gap-4 border-t border-[rgb(33_26_53/.08)] pt-4 dark:border-white/10">
            <label className="flex items-start gap-3 text-sm text-strong">
              <Checkbox className="mt-0.5" checked={form.signedElsewhere} onCheckedChange={(checked) => set("signedElsewhere", checked)} />
              <span>
                This copy was already signed outside Selestial, and I checked it
                <span className="mt-0.5 block text-muted-foreground">Selestial did not collect these signatures. Your name and what you checked are recorded as the verification. Leave this off and the upload is just a document that has not been signed.</span>
              </span>
            </label>
            {form.signedElsewhere ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Who signed" hint="Names, separated by commas">
                  <TextInput value={form.signers} onChange={(event) => set("signers", event.target.value)} />
                </Field>
                <Field label="When">
                  <TextInput type="date" value={form.signedOn} onChange={(event) => set("signedOn", event.target.value)} />
                </Field>
                <Field label="How you checked it" className="sm:col-span-2">
                  <TextInput value={form.how} onChange={(event) => set("how", event.target.value)} placeholder="Compared the signed PDF to the original and asked the client" />
                </Field>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {agreement ? null : <p className={plainText}>An official form is kept as you brought it in. Selestial never writes or replaces one.</p>}
      <FormError message={error} />
      <div>
        <Button variant="primary" size="lg" className="min-w-40" loading={busy} disabled={agreement && !form.docType} onClick={file}>
          File it
        </Button>
      </div>
    </div>
  );
}
