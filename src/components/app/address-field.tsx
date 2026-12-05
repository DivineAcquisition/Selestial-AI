"use client";

import { useRef } from "react";

import { AddressSuggestions, useAddressSearch } from "@/components/address-search";
import { Field, TextInput } from "@/components/app/form";
import type { PickedAddress } from "@/lib/app/address";
import { joinIds, markComposite, useFieldControl } from "@/components/ui/selection/field-context";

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
 * field, so every form still works. The search itself is src/components/address-search.tsx.
 */
export function AddressField({ label, value, onChange, onPick, required, disabled, className, hint, error, onBlur }: Props) {
  const box = useRef<HTMLSpanElement>(null);
  const search = useAddressSearch({ value, onChange, onPick, onBlur, box });
  return (
    <Field
      label={label}
      required={required}
      hint={search.message ?? hint ?? (search.enabled ? "Start typing and pick the address, or type it in full. Add an apartment, suite or unit in its own field." : undefined)}
      error={error}
      className={className}
    >
      <AddressBox box={box}>
        <AddressInput {...search.inputProps} required={required} disabled={disabled} />
        {search.enabled && search.searching ? (
          <span role="status" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
            Searching…
          </span>
        ) : null}
        <AddressSuggestions search={search} label={label} />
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
