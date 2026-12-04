"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Field, TextInput } from "@/components/app/form";
import { MapPin } from "@/components/icons";
import { AddressSearchError, CAUSE_WORDS, details, mapsKey, newSession, suggest, type PickedAddress, type Suggestion } from "@/lib/app/address";
import { joinIds, markComposite, useFieldControl } from "@/components/ui/selection/field-context";
import { cn } from "@/lib/utils";
import { usePlacement } from "@/components/ui/selection/use-placement";

type Props = {
  label: string;
  value: string;
  /** What is typed in the street field. Typing always works, with or without a suggestion. */
  onChange: (value: string) => void;
  /** A suggestion was picked: fill every address field from it. */
  onPick: (address: PickedAddress) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  hint?: string;
  /** A problem with what is in the field, shown under it and announced with it. */
  error?: string | null;
  /** Leaving the street field, after the suggestion list has had its chance to take a click. */
  onBlur?: () => void;
};

/**
 * The street field of an address, with Google's US address suggestions as you type. Picking one fills
 * the rest of the address (and its map location) through `onPick`. Without the Maps key it is a plain
 * field, so every form still works.
 */
export function AddressField({ label, value, onChange, onPick, required, disabled, className, hint, error, onBlur }: Props) {
  const enabled = mapsKey() !== null;
  const list = useId();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  /** Searching: a request is out. Empty: Google answered with nothing for what was typed. */
  const [searching, setSearching] = useState(false);
  const [empty, setEmpty] = useState(false);
  const session = useRef<string>("");
  const typed = useRef(false);
  const box = useRef<HTMLSpanElement>(null);
  // Suggestions for an earlier, longer search are not shown once the field is nearly empty again.
  const shown = value.trim().length >= 3 ? options : [];
  const placement = usePlacement(box, enabled && open && shown.length > 0);

  // Ask Google a moment after typing stops, and drop an answer that arrives after newer typing.
  useEffect(() => {
    if (!enabled || !typed.current) return;
    const query = value.trim();
    // Under three letters nothing is asked; the "no match" hint is hidden by the length check where it is shown.
    if (query.length < 3) return;
    if (!session.current) session.current = newSession();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      suggest(query, session.current, controller.signal)
        .then((found) => {
          setOptions(found);
          setActive(-1);
          setOpen(found.length > 0);
          setEmpty(found.length === 0);
          setProblem(null);
        })
        .catch((error: unknown) => {
          if ((error as { name?: string })?.name === "AbortError") return;
          setOptions([]);
          setEmpty(false);
          setProblem(error instanceof AddressSearchError ? CAUSE_WORDS[error.cause] : CAUSE_WORDS.unknown);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, enabled]);

  async function pick(option: Suggestion) {
    setOpen(false);
    setOptions([]);
    typed.current = false;
    try {
      onPick(await details(option.placeId, session.current || newSession()));
      setProblem(null);
    } catch (error) {
      // Keep what was chosen as typed text so nothing is lost; the person finishes the rest by hand.
      onChange(option.main);
      setProblem(error instanceof AddressSearchError && error.cause !== "unknown" ? CAUSE_WORDS[error.cause] : "That address could not be filled in. Enter the city, state and ZIP below.");
    } finally {
      session.current = "";
    }
  }

  const input = (
    <AddressInput
      value={value}
      onChange={(event) => {
        typed.current = true;
        onChange(event.target.value);
      }}
      required={required}
      disabled={disabled}
      autoComplete={enabled ? "off" : "address-line1"}
      role={enabled ? "combobox" : undefined}
      aria-expanded={enabled ? open : undefined}
      aria-controls={enabled ? list : undefined}
      aria-autocomplete={enabled ? "list" : undefined}
      aria-activedescendant={enabled && open && active >= 0 ? `${list}-${active}` : undefined}
      onBlur={() =>
        setTimeout(() => {
          setOpen(false);
          onBlur?.();
        }, 120)
      }
      onFocus={() => setOpen(shown.length > 0)}
      onKeyDown={(event) => {
        if (!enabled || !open || shown.length === 0) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActive((current) => (current + step + shown.length) % shown.length);
        } else if (event.key === "Enter" && active >= 0) {
          event.preventDefault();
          void pick(shown[active]);
        } else if (event.key === "Escape") {
          setOpen(false);
        }
      }}
    />
  );

  return (
    <Field
      label={label}
      required={required}
      hint={problem ?? (empty && value.trim().length >= 3 ? "No matching address. Keep typing, or enter it in full: a typed address is saved the same way." : (hint ?? (enabled ? "Start typing and pick the address, or type it in full. Add an apartment, suite or unit in its own field." : undefined)))}
      error={error}
      className={className}
    >
      <AddressBox box={box}>
        {input}
        {enabled && searching ? (
          <span role="status" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
            Searching…
          </span>
        ) : null}
        {enabled && open && shown.length > 0 ? (
          <ul id={list} role="listbox" aria-label={`Suggested addresses for ${label}`} style={{ maxHeight: placement.maxHeight }} className={cn("absolute inset-x-0 z-popover overflow-auto rounded-xl border border-border bg-popover p-1 shadow-lg shadow-black/10", placement.side === "top" ? "bottom-full mb-1" : "top-full mt-1")}>
            {shown.map((option, index) => (
              <li
                key={option.placeId}
                id={`${list}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void pick(option)}
                onMouseEnter={() => setActive(index)}
                className={cn("flex cursor-pointer items-start gap-2 rounded-md px-2.5 py-2 text-sm", index === active ? "bg-muted" : "")}
              >
                <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-strong">{option.main}</span>
                  {option.secondary ? <span className="block truncate text-xs text-muted-foreground">{option.secondary}</span> : null}
                </span>
              </li>
            ))}
            <li role="presentation" className="px-2.5 pt-1 pb-0.5 text-right text-[10px] text-muted-foreground">
              Suggestions from Google
            </li>
          </ul>
        ) : null}
      </AddressBox>
    </Field>
  );
}

/**
 * The street input and its suggestion list, as one control inside the Field. It is marked composite so
 * the Field labels the input itself (by id) and puts the hint on the input, not on a wrapper.
 */
function AddressBox({ box, children }: { box: React.RefObject<HTMLSpanElement | null>; children: React.ReactNode }) {
  return (
    <span ref={box} className="relative block">
      {children}
    </span>
  );
}
markComposite(AddressBox);

function AddressInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const field = useFieldControl();
  return <TextInput {...props} id={field?.controlId} aria-describedby={joinIds(props["aria-describedby"], field?.describedBy)} aria-invalid={field?.invalid || undefined} />;
}
