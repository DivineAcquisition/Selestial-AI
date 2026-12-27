"use client";

/**
 * A press that only opens something to read: a door, a tab, a step. An agent's earlier records are shown read only inside a
 * disabled fieldset (billing/entitlements.tsx), which would switch these off with everything else and leave what is behind
 * them unreadable. There this is drawn as an element the fieldset doesn't reach. Never use it for a press that changes a record.
 */
import { createContext, useContext, type ComponentPropsWithoutRef, type KeyboardEvent, type Ref } from "react";

import { cn } from "@/lib/utils";

export const ReadOnlyView = createContext(false);

type Props = Omit<ComponentPropsWithoutRef<"button">, "type" | "onClick" | "onKeyDown"> & {
  ref?: Ref<HTMLElement>;
  onClick?: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
};

export function OpenButton({ ref, disabled, onClick, onKeyDown, className, children, ...rest }: Props) {
  const readOnly = useContext(ReadOnlyView);
  if (!readOnly)
    return (
      <button type="button" ref={ref as Ref<HTMLButtonElement>} disabled={disabled} onClick={onClick} onKeyDown={onKeyDown} className={className} {...rest}>
        {children}
      </button>
    );
  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      {...(rest as ComponentPropsWithoutRef<"div">)}
      ref={ref as Ref<HTMLDivElement>}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (disabled || event.defaultPrevented || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onClick?.();
      }}
      className={cn("cursor-pointer", className)}
    >
      {children}
    </div>
  );
}
