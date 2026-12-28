"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { DriveTeach } from "@/components/app/knowledge/drive";
import { Notice, ToneBadge } from "@/components/app/knowledge/shared";
import { VoiceTeach } from "@/components/app/knowledge/voice";
import { WebTeach } from "@/components/app/knowledge/web";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox, Select, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { entryPath, KNOWLEDGE_ROOT, sourcePath, TEACH_MODES, teachPath, UPLOAD_ACCEPT, type TeachMode } from "@/lib/app/knowledge";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** Teach Selestial: every way in, side by side. Whatever comes in is a draft until an Owner or Manager approves it. */
export function TeachSelestial() {
  const params = useSearchParams();
  const { role } = useCompany();
  const manager = role === "owner" || role === "manager";
  const mode = TEACH_MODES.find((m) => m.id === params.get("mode"))?.id ?? null;
  const chosen = TEACH_MODES.find((m) => m.id === mode);
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <Link href={mode ? teachPath() : KNOWLEDGE_ROOT} className="text-sm font-medium text-brand-600 hover:underline">
          ← {mode ? "All ways to teach" : "All knowledge"}
        </Link>
        <h2 className="font-heading text-xl tracking-tight text-strong">{chosen ? chosen.label : "Teach Selestial"}</h2>
        <p className="text-sm text-muted-foreground">{chosen ? chosen.hint : "Nothing you add here is used until an Owner or Manager approves it. Approved knowledge is cited wherever Chat or an agent uses it."}</p>
      </div>
      {mode === null ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TEACH_MODES.map((m) => {
            const locked = m.managers && !manager;
            return (
              <li key={m.id}>
                {locked ? (
                  <div className="h-full rounded-2xl border border-dashed border-border bg-card px-4 py-3.5 opacity-70">
                    <p className="text-sm font-semibold text-strong">{m.label}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Owners and Managers add sources. You can write entries and use templates.</p>
                  </div>
                ) : (
                  <Link href={teachPath(m.id)} className="block h-full rounded-2xl border border-border bg-card px-4 py-3.5 transition-all hover:-translate-y-px hover:border-brand-500/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-brand-500/40">
                    <p className="text-sm font-semibold text-strong">{m.label}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{m.hint}</p>
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      ) : chosen?.managers && !manager ? (
        <Notice>Owners and Managers add sources. You can write an entry yourself or start from a template.</Notice>
      ) : (
        <ModeBody mode={mode} />
      )}
    </div>
  );
}

function ModeBody({ mode }: { mode: TeachMode }) {
  switch (mode) {
    case "write":
      return <WriteTeach />;
    case "chat":
      return <ChatTeach />;
    case "upload":
      return <UploadTeach />;
    case "paste":
      return <PasteTeach />;
    case "drive":
      return <DriveTeach />;
    case "web":
      return <WebTeach />;
    case "templates":
      return <TemplatesTeach />;
    case "voice":
      return <VoiceTeach />;
  }
}

function useCollections() {
  const { companyId } = useCompany();
  return useQuery(api.knowledgeBase.workspace, { companyId });
}

function WriteTeach() {
  const { companyId } = useCompany();
  const router = useRouter();
  const frame = useCollections();
  const create = useMutation(api.knowledgeBase.create);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const { busy, error, run } = useRun();
  if (!frame) return <Skeleton className="h-72 rounded-2xl" />;
  const collection = collectionId ?? frame.collections[0]?.id ?? null;
  const go = (submit: boolean) =>
    run(async () => {
      if (!collection) return;
      const made = await create({ companyId, collectionId: collection, title, body, kind: (kind ?? undefined) as never, submit });
      router.push(entryPath(made.entryId));
    });
  return (
    <form className="grid max-w-3xl gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5" onSubmit={(e) => (e.preventDefault(), void go(false))}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Collection">
          <Select value={collection} options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
        </Field>
        <Field label="Kind" hint="Leave it and the collection decides.">
          <Select value={kind} emptyLabel="Collection's usual kind" placeholder="Collection's usual kind" options={frame.kinds.map((k) => ({ value: k.id, label: k.label }))} onValueChange={setKind} />
        </Field>
      </div>
      <Field label="Title" required>
        <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="What we do when a client isn't home" />
      </Field>
      <Field label="What Selestial should know" required hint="Write it as you would explain it to a new manager. Who, when, what to do, and what not to promise.">
        <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={12} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="secondary" disabled={busy || !title.trim() || !body.trim()}>
          Save as draft
        </Button>
        <Button type="button" size="sm" disabled={busy || !title.trim() || !body.trim()} onClick={() => go(true)}>
          Send for approval
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

function ChatTeach() {
  return (
    <div className="grid max-w-3xl gap-3 rounded-2xl border border-border bg-card px-4 py-4 text-sm sm:px-5">
      <p className="text-strong">
        Open Chat and explain it the way you would to a new manager, for example: <em>&ldquo;Teach Selestial our lockout policy: if a client isn&apos;t home…&rdquo;</em>
      </p>
      <p className="text-muted-foreground">
        Selestial writes a draft entry from what you say and links to it in the conversation. Open the draft to check the words, then send it for approval. Nothing is used until an Owner or Manager approves it, and Chat can&apos;t change a Playbook setting, price or pay this way.
      </p>
      <p className="text-muted-foreground">Chat also answers from approved knowledge and cites the entries it used. When nothing approved answers a question, the question shows up in Needs review so you can teach it.</p>
      <Link href="/app/chat" className={cn(buttonVariants({ variant: "primary", size: "sm" }), "justify-self-start")}>
        Open Chat
      </Link>
    </div>
  );
}

function UploadTeach() {
  const { companyId } = useCompany();
  const router = useRouter();
  const frame = useCollections();
  const uploadUrl = useMutation(api.knowledgeSources.uploadUrl);
  const add = useMutation(api.knowledgeSources.addUpload);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const { busy, error, run, setError } = useRun();
  const tooBig = file ? file.size > 15 * 1024 * 1024 : false;
  return (
    <div className="grid max-w-3xl gap-4">
      <form
        className="grid gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!file) return;
          if (tooBig) return setError("Files up to 15 MB can be read. Split a larger document, or paste the part you need.");
          void run(async () => {
            const url = await uploadUrl({ companyId });
            const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
            if (!response.ok) throw new InputNotice("The file didn’t upload. Try again.");
            const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
            const made = await add({ companyId, storageId, name: file.name, collectionId: collectionId ?? undefined, keepOriginal });
            router.push(sourcePath(made.sourceId));
          });
        }}
      >
        <Field label="File" hint="Word (.docx), Excel (.xlsx), CSV, text, Markdown, saved web pages, PDFs and photos of documents. Up to 15 MB.">
          <input ref={input} type="file" accept={UPLOAD_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-strong file:mr-3 file:rounded-lg file:border-0 file:bg-brand-950 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand-300" />
        </Field>
        {frame ? (
          <Field label="Collection for its drafts" hint="Selestial suggests a collection for each draft; this is where the rest go.">
            <Select value={collectionId} emptyLabel="Let Selestial choose" placeholder="Let Selestial choose" options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
          </Field>
        ) : null}
        <SwitchRow
          density="compact"
          title="Keep the original file"
          description="Off: Selestial keeps only the words it read and deletes the file once it is read. On: the file is kept so you can open it later; it is deleted when you remove the source."
          checked={keepOriginal}
          onChange={setKeepOriginal}
        />
        <div>
          <Button type="submit" size="sm" disabled={busy || !file}>
            Read this file
          </Button>
        </div>
        <FormError message={error} />
      </form>
      <SupportMatrix />
    </div>
  );
}

/** What can be read, how, and what it costs. Prices are the rate card's (convex/lib/billing/rateCards.ts). */
export function SupportMatrix() {
  const rows = [
    ["Word (.docx)", "Headings, paragraphs, lists and tables. Comments, headers, footers and pictures are skipped and listed.", "Free"],
    ["Excel (.xlsx), CSV", "Every visible sheet, with its column names on every row. Hidden sheets are skipped. Formulas are read as their last saved values.", "Free"],
    ["Text, Markdown, saved web pages", "The words; scripts, menus and page furniture are dropped.", "Free"],
    ["Google Docs and Sheets", "Read through Google Drive, like Word and Excel.", "Free"],
    ["A public web page", "One page's text, read from its address. Its links aren't followed; pages behind a login or built with JavaScript can't be read.", "Free"],
    ["PDFs and photos of documents", "Read by AI, after you see the page count and agree to the credits. Unclear words are flagged for you.", "1 credit per 10 pages"],
    ["Voice notes and recordings", "Transcribed by ElevenLabs after you see the length and agree to the credits, with speakers labelled. Charged for the real length.", "1 credit per 10 minutes"],
    ["Calls from HighLevel or Quo", "The transcript the phone platform already made, once transcription is turned on there.", "Free"],
    ["Drafting entries with Selestial", "Selestial organizes what was read into draft entries for review. Splitting by headings yourself is free.", "1 credit"],
    ["Older Word (.doc), Excel (.xls), PowerPoint", "Not read. Save as .docx, .xlsx or PDF.", "—"],
  ];
  return (
    <section className="rounded-2xl border border-border bg-card">
      <header className="border-b border-border px-4 py-3 sm:px-5">
        <h3 className="font-heading text-sm tracking-tight text-strong">What Selestial can read</h3>
        <p className="text-xs text-muted-foreground">Failed reading is never charged. Reading a file again that hasn&apos;t changed is free.</p>
      </header>
      <table className="w-full text-left text-sm">
        <thead className="sr-only">
          <tr>
            <th>Format</th>
            <th>What is kept</th>
            <th>Cost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(([format, what, cost]) => (
            <tr key={format}>
              <th scope="row" className="w-44 px-4 py-2.5 align-top font-medium text-strong sm:px-5">
                {format}
              </th>
              <td className="px-2 py-2.5 align-top text-muted-foreground">{what}</td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right align-top text-strong sm:px-5">{cost}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PasteTeach() {
  const { companyId } = useCompany();
  const router = useRouter();
  const frame = useCollections();
  const add = useMutation(api.knowledgeSources.addText);
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid max-w-3xl gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const made = await add({ companyId, label, text, collectionId: collectionId ?? undefined });
          router.push(sourcePath(made.sourceId));
        });
      }}
    >
      <Field label="What it is" required>
        <TextInput value={label} onChange={(e) => setLabel(e.target.value)} maxLength={160} placeholder="Employee handbook, section 4" />
      </Field>
      <Field label="Text" required hint="Leave out door codes, passwords and bank details; Selestial won't keep them in drafts.">
        <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={14} />
      </Field>
      {frame ? (
        <Field label="Collection for its drafts">
          <Select value={collectionId} emptyLabel="Let Selestial choose" placeholder="Let Selestial choose" options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
        </Field>
      ) : null}
      <div>
        <Button type="submit" size="sm" disabled={busy || !label.trim() || !text.trim()}>
          Read this text
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

function TemplatesTeach() {
  const { companyId } = useCompany();
  const router = useRouter();
  const list = useQuery(api.knowledgeBase.templates, { companyId });
  const use = useMutation(api.knowledgeBase.useTemplates);
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, error, run } = useRun();
  if (!list) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <div className="grid max-w-3xl gap-4">
      <Notice>
        Templates are common cleaning-company starting points, not your policy. Each becomes a draft with [FILL IN] blanks; it can&apos;t be approved until you replace them. Guarantees, pay, legal and safety wording is never approved for you.
      </Notice>
      <ul className="grid gap-2">
        {list.map((t) => {
          const on = chosen.includes(t.key);
          return (
            <li key={t.key}>
              <label className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border bg-card px-4 py-3", on ? "border-brand-500/50 bg-brand-950/40" : "border-border")}>
                <Checkbox checked={on} onCheckedChange={(next: boolean) => setChosen(next ? [...chosen, t.key] : chosen.filter((k) => k !== t.key))} />
                <span className="grid gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-strong">
                    {t.title}
                    {t.sensitive ? <ToneBadge tone="warning">Check carefully</ToneBadge> : null}
                  </span>
                  <span className="text-xs text-muted-foreground">{t.summary}</span>
                  {t.sensitive ? <span className="text-xs text-warning-foreground">{t.sensitive}</span> : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy || chosen.length === 0}
          onClick={() =>
            run(async () => {
              const made = await use({ companyId, keys: chosen });
              router.push(made.created.length === 1 ? entryPath(made.created[0]) : `${KNOWLEDGE_ROOT}?state=draft`);
            })
          }
        >
          Start {chosen.length || ""} draft{chosen.length === 1 ? "" : "s"}
        </Button>
        <FormError message={error} />
      </div>
    </div>
  );
}
