"use client";

import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldControlContext, isComposite, joinIds } from "@/components/ui/selection/field-context";
import { announcePlanLimit } from "@/lib/app/plan-limit";
import { useRecentSignIn } from "@/lib/app/recent-sign-in";
import { failureKind, messageOf } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

export { messageOf };

/** Runs one request at a time and keeps what went wrong in words. `again` does the last one once more, for Retry.
 *
 * `repeatable` is for work that is the same done twice (marking something read, hiding a card). When nobody can tell whether
 * it went through, the person is told to try again, not to go and look first as they must before repeating a payment.
 */
export function useRun({ repeatable = false }: { repeatable?: boolean } = {}) {
  const pending = useRef(false);
  const last = useRef<(() => Promise<unknown>) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmingIfNeeded = useRecentSignIn();
  async function run<T>(work: () => Promise<T>): Promise<T | undefined> {
    // A second submit can arrive before React paints the disabled button.
    if (pending.current) return undefined;
    pending.current = true;
    last.current = work;
    setBusy(true);
    setError(null);
    try {
      // A change that needs a recent sign-in asks the person to confirm it's them, then goes once more.
      return await confirmingIfNeeded(work);
    } catch (caught) {
      const unclear = failureKind(caught) === "server" || failureKind(caught) === "unknown";
      setError(repeatable && unclear ? "That didn't go through. Try again." : messageOf(caught));
      announcePlanLimit(caught);
      return undefined;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const again = () => {
    if (last.current) void run(last.current);
  };
  return { busy, error, run, setError, again };
}

/**
 * The app's text field: 40px, white with an edge in the field tone (globals.css, "The operator application"), a
 * violet edge and ring on focus, red when invalid. 16px text on a phone so focusing it never zooms the page.
 */
const control =
  "block w-full min-h-control-md rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base text-strong placeholder:text-placeholder transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none hover:not-focus-visible:not-disabled:not-aria-invalid:border-field-hover focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand-500/20 aria-invalid:border-destructive/70 aria-invalid:focus-visible:ring-destructive/16 disabled:cursor-not-allowed disabled:border-control disabled:bg-muted disabled:text-muted-foreground sm:text-sm";

/**
 * A labelled control. A hint and an error are tied to the control with aria-describedby, and an error
 * marks it invalid, so a screen reader announces the problem with the field it belongs to.
 *
 * A native input, select or textarea is wrapped in the label and given the description directly. A
 * composite control from the selection system (Select, SearchableSelect, MultiSelect, RadioGroup) is
 * not: its focusable element is inside it, so it reads the ids from context and names itself. `aside`
 * sits under the control, outside the label, for a source chip or a suggestion with its own buttons.
 *
 * Every field has the same three parts: the label, the control, and the words beneath it (error, hint,
 * aside). The words sit outside the label, so they are not read as part of the field's name. In a grid
 * made only of fields the three parts line up across the row (globals.css, "Fields in a row line up").
 */
export function Field({ label, hint, error, children, className, aside, required }: { label: string; hint?: string; error?: string | null; children: React.ReactNode; className?: string; aside?: React.ReactNode; required?: boolean }) {
  const id = useId();
  const described = joinIds(error ? `${id}-error` : null, hint ? `${id}-hint` : null);
  const context = { controlId: `${id}-control`, labelId: `${id}-label`, describedBy: described, invalid: Boolean(error), required };
  const composite = isValidElement(children) && isComposite(children.type);
  const words =
    error || hint || aside ? (
      <div className="grid min-w-0 gap-1 pt-1.5">
        {error ? (
          <span id={`${id}-error`} className="text-xs font-medium text-destructive-foreground">
            {error}
          </span>
        ) : null}
        {hint ? (
          <span id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </span>
        ) : null}
        {aside}
      </div>
    ) : null;
  const title = (
    <>
      {label}
      {required ? (
        <span className="ml-0.5 text-muted-foreground" aria-hidden>
          *
        </span>
      ) : null}
    </>
  );
  if (composite) {
    return (
      <FieldControlContext.Provider value={context}>
        <div data-field className={cn("grid min-w-0 content-start text-sm", className)}>
          <label id={context.labelId} htmlFor={context.controlId} className="pb-1.5 font-medium text-strong">
            {title}
          </label>
          {/* One box for the control, however many elements it draws (a searchable select adds its own status lines). */}
          <div className="grid min-w-0 content-start gap-1.5">{children}</div>
          {words}
        </div>
      </FieldControlContext.Provider>
    );
  }
  const linked = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, { "aria-describedby": joinIds(children.props["aria-describedby"] as string | undefined, described), ...(error ? { "aria-invalid": true } : {}), ...(required ? { required: true } : {}) })
    : children;
  return (
    <FieldControlContext.Provider value={context}>
      <div data-field className={cn("grid min-w-0 content-start text-sm", className)}>
        <label data-field-label className="grid min-w-0 content-start gap-1.5">
          <span className="font-medium text-strong">{title}</span>
          <span className="grid min-w-0 content-start gap-1.5">{linked}</span>
        </label>
        {words}
      </div>
    </FieldControlContext.Provider>
  );
}

/** The text input look, for inputs drawn by another component (the address search). */
export const textInputClass = control;

export function TextInput(props: React.ComponentProps<"input">) {
  return <input {...props} className={cn(control, props.className)} />;
}

export function TextArea(props: React.ComponentProps<"textarea">) {
  return <textarea rows={3} {...props} className={cn(control, "min-h-20", props.className)} />;
}

/**
 * What went wrong, where the form says it. On a long page that place can be far from the button that was pressed, and then
 * nothing seems to happen, so an error that appears out of sight is brought into view. One already there when the page
 * opened moves nothing.
 *
 * `onRetry` adds Retry, for a press that isn't a form with its own button to press again (docs/reliability/04-errors.md).
 */
export function FormError({ message, onRetry, busy, className }: { message: string | null; onRetry?: () => void; busy?: boolean; className?: string }) {
  const line = useRef<HTMLDivElement>(null);
  const seen = useRef(message);
  useEffect(() => {
    const fresh = message !== seen.current;
    seen.current = message;
    const node = line.current;
    if (!fresh || !message || !node || typeof IntersectionObserver === "undefined") return;
    // Asked of the browser, which also knows what a sheet's own scrolling hides.
    const watch = new IntersectionObserver(([entry]) => {
      watch.disconnect();
      if (entry.intersectionRatio < 0.5) node.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, [message]);
  if (!message) return null;
  return (
    <div ref={line} role="alert" className={cn("rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground", onRetry && "flex flex-wrap items-center justify-between gap-x-3 gap-y-2", className)}>
      <p className="min-w-0">{message}</p>
      {onRetry ? (
        <Button type="button" size="sm" variant="outline" loading={busy} onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}
