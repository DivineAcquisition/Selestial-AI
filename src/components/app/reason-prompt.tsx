"use client";

/**
 * The branded replacement for window.prompt when an action needs a reason: a dialog with one labelled
 * field, a named action and a way back. `ask` resolves with the trimmed reason, or null when the person
 * backs out. An empty reason cannot be sent. Render `element` once in the component that asks.
 */
import { useCallback, useRef, useState } from "react";

import { Field, TextInput } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";

export type ReasonOptions = {
  /** The question, specific to the action: "Why is this visit skipped?". */
  title: string;
  /** What the action does, in a sentence, when the title alone does not say. */
  description?: string;
  label?: string;
  hint?: string;
  placeholder?: string;
  /** The action, named for what it does: "Skip the visit". */
  confirmLabel: string;
  /** Whether the action may go ahead without a reason. Off by default. */
  optional?: boolean;
};

export function useReasonPrompt() {
  // The words stay while the dialog closes, so its title does not go blank on the way out.
  const [options, setOptions] = useState<ReasonOptions | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<((value: string | null) => void) | null>(null);

  const finish = useCallback((value: string | null) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  }, []);

  const ask = useCallback((next: ReasonOptions) => {
    resolver.current?.(null);
    setOptions(next);
    setOpen(true);
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const element = (
    <Modal open={open} onClose={() => finish(null)} title={options?.title ?? ""} description={options?.description}>
      {options ? <ReasonForm options={options} onDone={finish} /> : null}
    </Modal>
  );
  return { ask, element };
}

export function ReasonForm({ options, onDone }: { options: ReasonOptions; onDone: (value: string | null) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3"
      // The message below says what is missing; the browser's own bubble would show instead of it.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const value = reason.trim();
        if (!value && !options.optional) return setError("Give a reason first.");
        onDone(value);
      }}
    >
      <Field label={options.label ?? "Reason"} hint={options.hint} error={error} required={!options.optional}>
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder={options.placeholder} autoFocus />
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" size="sm" onClick={() => onDone(null)}>
          Go back
        </Button>
        <Button type="submit" size="sm">
          {options.confirmLabel}
        </Button>
      </div>
    </form>
  );
}
