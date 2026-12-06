"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { entryPath } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";

/**
 * Answers a question Selestial couldn't, right in Needs review. The answer becomes an entry; "Save and approve"
 * makes it available to agents at once, "Save for approval" leaves it waiting for an approver.
 */
export function GapAnswer({ reviewId, question }: { reviewId: string; question: string }) {
  const { companyId } = useCompany();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const answer = useMutation(api.knowledgeImprove.answerGap);
  const [open, setOpen] = useState(false);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const { busy, error, run } = useRun();
  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)}>
        Answer it
      </Button>
    );
  }
  const collections = frame?.collections ?? [];
  const collection = collectionId ?? collections.find((c) => c.starter === "communication")?.id ?? collections[0]?.id ?? null;
  const save = (approve: boolean) => run(async () => (collection ? void (await answer({ companyId, reviewId, collectionId: collection, title, body, approve })) : undefined));
  return (
    <form className="grid w-full gap-3 rounded-xl border border-border bg-muted/30 p-3" onSubmit={(e) => (e.preventDefault(), void save(true))} aria-label="Answer this question">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Collection">
          <Select value={collection} options={collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
        </Field>
        <Field label="Title" hint="Leave it and the question names it.">
          <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={question.slice(0, 60)} />
        </Field>
      </div>
      <Field label="The answer" required hint="As Selestial should give it. Only what you actually do or offer.">
        <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={5} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || !body.trim() || !collection}>
          Save and approve
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy || !body.trim() || !collection} onClick={() => void save(false)}>
          Save for approval
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

/** "Use as the answer" for a suggestion from a reply to a client: it becomes an entry in review, to edit before approving. */
export function UseSuggestion({ reviewId }: { reviewId: string }) {
  const { companyId } = useCompany();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const adopt = useMutation(api.knowledgeImprove.useSuggestion);
  const router = useRouter();
  const { busy, error, run } = useRun();
  const collection = frame?.collections.find((c) => c.starter === "communication")?.id ?? frame?.collections[0]?.id ?? null;
  return (
    <>
      <Button
        size="sm"
        disabled={busy || !collection}
        onClick={() =>
          void run(async () => {
            if (!collection) return;
            const made = await adopt({ companyId, reviewId, collectionId: collection });
            router.push(entryPath(made.entryId));
          })
        }
      >
        Use as the answer
      </Button>
      <FormError message={error} />
    </>
  );
}
