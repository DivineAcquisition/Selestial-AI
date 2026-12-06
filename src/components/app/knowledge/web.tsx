"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Notice } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { sourcePath } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";

/**
 * A web page as a source: one public page, read as text for free. Its links are not followed and nothing on it is
 * obeyed. Then draft entries from it like any document. Owners and Managers.
 */
export function WebTeach() {
  const { companyId, role } = useCompany();
  const router = useRouter();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const add = useMutation(api.knowledgeWeb.add);
  const [url, setUrl] = useState("");
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const { busy, error, run } = useRun();
  if (role !== "owner" && role !== "manager") return <Notice>Owners and Managers add web pages. You can paste the page&apos;s text, or ask one of them.</Notice>;
  if (!frame) return <Skeleton className="h-40 rounded-2xl" />;
  return (
    <form
      className="grid max-w-3xl gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const made = await add({ companyId, url, collectionId: collectionId ?? undefined });
          router.push(sourcePath(made.sourceId));
        });
      }}
    >
      <Field label="Page address" required hint="One public page, such as your FAQ or policies page. Selestial reads its text for free; it doesn't follow its links.">
        <TextInput value={url} onChange={(event) => setUrl(event.target.value)} inputMode="url" placeholder="https://yourcompany.com/faq" maxLength={500} />
      </Field>
      <Field label="Collection" hint="Optional. Drafts from it go here.">
        <Select value={collectionId} emptyLabel="Let Selestial choose" placeholder="Let Selestial choose" options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
      </Field>
      <p className="text-xs text-muted-foreground">Pages behind a login, and pages that build their words with JavaScript, can&apos;t be read: paste their text instead. Nothing from the page is used until an Owner or Manager approves the entries made from it.</p>
      <div>
        <Button type="submit" size="sm" disabled={busy || !url.trim()}>
          Read the page
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}
