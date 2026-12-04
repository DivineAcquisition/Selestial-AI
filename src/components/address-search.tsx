"use client";

/**
 * Google address suggestions for a street input, without any page's look: the typing, the request timing,
 * the keyboard and the pick (src/lib/app/address.ts does the requests). The app's labelled field
 * (src/components/app/address-field.tsx) and the public pages' own inputs (booking page, quote page,
 * cleaner onboarding) all use it, each drawing the input in its own style.
 *
 * Without the Maps key it is a plain input. A typed address is always accepted: a suggestion helps and is
 * never required.
 */
import { useEffect, useId, useRef, useState } from "react";

import { MapPin } from "@/components/icons";
import { usePlacement } from "@/components/ui/selection/use-placement";
import { AddressSearchError, CAUSE_WORDS, details, failureWords, mapsKey, newSession, suggest, type PickedAddress, type Suggestion } from "@/lib/app/address";
import { cn } from "@/lib/utils";

type Options = {
  value: string;
  /** What is typed in the street input. Typing always works, with or without a suggestion. */
  onChange: (value: string) => void;
  /** A suggestion was picked: fill the rest of the address from it. */
  onPick: (address: PickedAddress) => void;
  /** Leaving the input, after the list has had its chance to take a click. */
  onBlur?: () => void;
  /** The box around the input and the list, which the list measures to open up or down. */
  box: React.RefObject<HTMLElement | null>;
};

/** The state and input wiring of one address search. Spread `inputProps` on the street input. */
export function useAddressSearch({ value, onChange, onPick, onBlur, box }: Options) {
  const enabled = mapsKey() !== null;
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  /** Searching: a request is out. Empty: Google answered with nothing for what was typed. */
  const [searching, setSearching] = useState(false);
  const [empty, setEmpty] = useState(false);
  const session = useRef<string>("");
  const typed = useRef(false);
  // Suggestions for an earlier, longer search are not shown once the field is nearly empty again.
  const shown = value.trim().length >= 3 ? options : [];
  const listOpen = enabled && open && shown.length > 0;
  const placement = usePlacement(box, listOpen);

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
          setProblem(failureWords(error));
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

  const inputProps = {
    value,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      typed.current = true;
      onChange(event.target.value);
    },
    autoComplete: enabled ? "off" : "address-line1",
    role: enabled ? ("combobox" as const) : undefined,
    "aria-expanded": enabled ? open : undefined,
    "aria-controls": enabled ? listId : undefined,
    "aria-autocomplete": enabled ? ("list" as const) : undefined,
    "aria-activedescendant": listOpen && active >= 0 ? `${listId}-${active}` : undefined,
    onBlur: () =>
      setTimeout(() => {
        setOpen(false);
        onBlur?.();
      }, 120),
    onFocus: () => setOpen(shown.length > 0),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (!listOpen) return;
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
    },
  };

  /** What to tell the person under the input, if anything: a refusal, or no match for what was typed. */
  const message = problem ?? (empty && value.trim().length >= 3 ? "No matching address. Keep typing, or enter it in full: a typed address is saved the same way." : null);

  return { enabled, listId, listOpen, shown, active, setActive, searching, message, placement, inputProps, pick };
}

export type AddressSearch = ReturnType<typeof useAddressSearch>;

/** Colors for the list, so it can match the page it is on. The app's defaults are used when left out. */
export type SuggestionLook = { list?: string; active?: string; main?: string; muted?: string };

/** The suggestions under the input. It sits inside the relative box that holds the input. */
export function AddressSuggestions({ search, label, look }: { search: AddressSearch; label: string; look?: SuggestionLook }) {
  if (!search.listOpen) return null;
  return (
    <ul id={search.listId} role="listbox" aria-label={`Suggested addresses for ${label}`} style={{ maxHeight: search.placement.maxHeight }} className={cn("absolute inset-x-0 z-popover overflow-auto rounded-xl border p-1 text-left shadow-lg shadow-black/10", look?.list ?? "border-border bg-popover", search.placement.side === "top" ? "bottom-full mb-1" : "top-full mt-1")}>
      {search.shown.map((option, index) => (
        <li
          key={option.placeId}
          id={`${search.listId}-${index}`}
          role="option"
          aria-selected={index === search.active}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void search.pick(option)}
          onMouseEnter={() => search.setActive(index)}
          className={cn("flex cursor-pointer items-start gap-2 rounded-md px-2.5 py-2 text-sm", index === search.active ? (look?.active ?? "bg-muted") : "")}
        >
          <MapPin className={cn("mt-0.5 size-4 shrink-0", look?.muted ?? "text-muted-foreground")} aria-hidden />
          <span className="min-w-0">
            <span className={cn("block truncate font-medium", look?.main ?? "text-strong")}>{option.main}</span>
            {option.secondary ? <span className={cn("block truncate text-xs", look?.muted ?? "text-muted-foreground")}>{option.secondary}</span> : null}
          </span>
        </li>
      ))}
      <li role="presentation" className={cn("px-2.5 pt-1 pb-0.5 text-right text-[10px]", look?.muted ?? "text-muted-foreground")}>
        Suggestions from Google
      </li>
    </ul>
  );
}

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur" | "role"> & {
  value: string;
  onChange: (value: string) => void;
  onPick: (address: PickedAddress) => void;
  onBlur?: () => void;
  /** Names the list for screen readers, as "Suggested addresses for …". */
  label: string;
  look?: SuggestionLook;
  /** The class of the line under the input that says why there are no suggestions. */
  messageClassName?: string;
};

/**
 * A street input with suggestions for a page with its own form style: pass that page's input class.
 * The page keeps its own label; the input takes the id, aria-label and other attributes given.
 */
export function AddressSearchInput({ value, onChange, onPick, onBlur, label, look, messageClassName, className, "aria-describedby": describedBy, ...rest }: InputProps) {
  const box = useRef<HTMLSpanElement>(null);
  const search = useAddressSearch({ value, onChange, onPick, onBlur, box });
  const messageId = useId();
  return (
    <span className="block">
      <span ref={box} className="relative block">
        <input {...rest} {...search.inputProps} aria-describedby={[describedBy, search.message ? messageId : null].filter(Boolean).join(" ") || undefined} className={className} />
        {search.enabled && search.searching ? (
          <span role="status" className={cn("pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs", look?.muted ?? "text-muted-foreground")}>
            Searching…
          </span>
        ) : null}
        <AddressSuggestions search={search} label={label} look={look} />
      </span>
      {search.message ? (
        <span id={messageId} role="status" className={cn("mt-1.5 block text-xs", messageClassName ?? "text-muted-foreground")}>
          {search.message}
        </span>
      ) : null}
    </span>
  );
}
