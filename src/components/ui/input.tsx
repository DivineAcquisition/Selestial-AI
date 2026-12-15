"use client";

import { Input as InputPrimitive } from "@base-ui/react/input";
import { Search } from "@/components/icons";
import * as React from "react";
import { cn } from "@/lib/utils";

export type FieldDensity = "default" | "compact";

export type InputProps = Omit<
  InputPrimitive.Props & React.RefAttributes<HTMLInputElement>,
  "size"
> & {
  size?: "sm" | "default" | "lg" | number;
  unstyled?: boolean;
  nativeInput?: boolean;
  density?: FieldDensity;
};

function densitySize(
  density: FieldDensity | undefined,
  size: InputProps["size"],
): InputProps["size"] {
  if (density === "compact") return "sm";
  if (size === "sm" || size === "lg" || typeof size === "number") return size;
  return "default";
}

const temporalTypes = new Set(["date", "time", "datetime-local", "month", "week"]);

/**
 * The field shell. White on light (the dark theme's field colour on dark), a 1px edge in the field tone so an input
 * is found by its outline, a violet edge and ring on focus, red on invalid. Heights are the shared control scale,
 * measured outside the border: 40px by default, 32px compact, 44px large, at every width.
 */
const inputShellClassName =
  "relative inline-flex w-full items-center rounded-lg border border-field bg-(--field-bg) text-base text-card-foreground ring-brand-500/16 transition-[box-shadow,border-color,background-color] duration-(--duration-fast) motion-reduce:transition-none dark:scheme-dark hover:not-has-disabled:not-has-focus-visible:not-has-aria-invalid:border-field-hover has-focus-visible:border-brand-500 has-focus-visible:ring-[3px] has-aria-invalid:border-destructive/70 has-focus-visible:has-aria-invalid:border-destructive has-focus-visible:has-aria-invalid:ring-destructive/16 has-autofill:bg-brand-500/[0.04] has-disabled:cursor-not-allowed has-disabled:border-control has-disabled:bg-muted has-disabled:text-muted-foreground sm:text-sm dark:has-aria-invalid:ring-destructive/24";

const shellHeight = { sm: "h-control-sm", default: "h-control-md", lg: "h-control-lg" } as const;

export function Input({
  className,
  size = "default",
  unstyled = false,
  nativeInput = false,
  density,
  style,
  ...props
}: InputProps): React.ReactElement {
  const resolvedSize = densitySize(density, size);
  const inputClassName = cn(
    "h-full w-full min-w-0 rounded-[inherit] bg-transparent px-[calc(--spacing(3)-1px)] text-inherit outline-none [transition:background-color_5000000s_ease-in-out_0s] placeholder:text-placeholder autofill:[-webkit-text-fill-color:var(--card-foreground)] disabled:cursor-not-allowed",
    unstyled && "h-auto",
    resolvedSize === "sm" && "px-[calc(--spacing(2.5)-1px)]",
    props.type === "search" &&
      "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none [&::-webkit-search-results-button]:appearance-none [&::-webkit-search-results-decoration]:appearance-none",
    props.type === "file" &&
      "text-muted-foreground file:me-3 file:bg-transparent file:font-medium file:text-foreground file:text-sm",
    temporalTypes.has(String(props.type)) &&
      "[&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-80 dark:[&::-webkit-calendar-picker-indicator]:invert [&::-webkit-calendar-picker-indicator]:hover:opacity-100",
  );

  return (
    <span
      className={
        cn(
          !unstyled && inputShellClassName,
          !unstyled && typeof resolvedSize === "string" && shellHeight[resolvedSize],
          className,
        ) || undefined
      }
      data-size={resolvedSize}
      data-slot="input-control"
    >
      {nativeInput ? (
        <input
          className={inputClassName}
          data-slot="input"
          size={typeof resolvedSize === "number" ? resolvedSize : undefined}
          style={typeof style === "function" ? undefined : style}
          {...props}
        />
      ) : (
        <InputPrimitive
          className={inputClassName}
          data-slot="input"
          size={typeof resolvedSize === "number" ? resolvedSize : undefined}
          style={style}
          {...props}
        />
      )}
    </span>
  );
}

/**
 * An input with something fixed to one end: a currency mark, a unit, a domain.
 * The affix is inside the border so the control still reads as one field.
 */
export function InputGroup({
  prefix,
  suffix,
  className,
  inputClassName,
  density = "default",
  ...props
}: Omit<React.ComponentProps<"input">, "prefix" | "suffix" | "size"> & {
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  inputClassName?: string;
  density?: FieldDensity;
}) {
  if (!prefix && !suffix) {
    return (
      <Input className={cn(className, inputClassName)} density={density} nativeInput {...props} />
    );
  }

  const resolvedSize = densitySize(density, "default");

  return (
    <span
      className={cn(inputShellClassName, typeof resolvedSize === "string" && shellHeight[resolvedSize], className)}
      data-size={resolvedSize}
      data-slot="input-group"
      role="group"
    >
      {prefix ? (
        <span className={cn("flex items-center text-muted-foreground", resolvedSize === "sm" ? "ps-[calc(--spacing(2.5)-1px)]" : "ps-[calc(--spacing(3)-1px)]")}>
          {prefix}
        </span>
      ) : null}
      <input
        data-slot="input"
        className={cn(
          "h-full w-full min-w-0 bg-transparent px-[calc(--spacing(3)-1px)] text-inherit outline-none placeholder:text-placeholder",
          prefix && "ps-2",
          suffix && "pe-2",
          resolvedSize === "sm" && "px-[calc(--spacing(2.5)-1px)]",
          inputClassName,
        )}
        {...props}
      />
      {suffix ? (
        <span className={cn("flex items-center text-muted-foreground", resolvedSize === "sm" ? "pe-[calc(--spacing(2.5)-1px)]" : "pe-[calc(--spacing(3)-1px)]")}>
          {suffix}
        </span>
      ) : null}
    </span>
  );
}

/** A search box with the magnifier inside it, for filter bars and tables. */
export function SearchInput({
  className,
  density = "compact",
  "aria-label": ariaLabel = "Search",
  placeholder = "Search",
  ...props
}: React.ComponentProps<"input"> & { density?: FieldDensity }) {
  return (
    <InputGroup
      className={className}
      density={density}
      prefix={<Search className="size-4" aria-hidden="true" />}
      aria-label={ariaLabel}
      placeholder={placeholder}
      type="search"
      {...props}
    />
  );
}

export { InputPrimitive };
