import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Buttons sit on the shared control scale (--spacing-control-*): 32px in dense tools (sm), 40px for ordinary
 * actions (default), 44px for the one action a page is about (lg). The same heights as inputs and selects, at
 * every width, so a row of controls lines up. One violet for the main action, lavender for a secondary one, a quiet
 * edge for the rest. Only the main action is lit; icons take the label's colour at full strength.
 *
 * Each filled variant carries a `ui-btn-*` marker. On pages without Violet Glass (booking, applying, the texted
 * links) and inside any `data-site-buttons` region, globals.css gives those markers the brand's lit gradient and
 * soft inset highlight. In the operator application and on Selestial's own public pages violet-glass.css paints the main action (`--primary-paint`), and its reflection and halo come from
 * `--primary-shadow`, read by the shadow utilities here so they compose with the focus ring.
 *
 * Variants (December 15): default / primary (the one filled action), secondary (lavender), outline (a quiet edge,
 * the usual second action), ghost (no edge, toolbars), subtle (a neutral fill, for a dense row of actions), ai (an
 * action that asks the agent: pale lavender with a lavender edge, so it never competes with the primary),
 * destructive and destructive-outline, link. In the workspace hover is #582bd9 (--button-hover) and pressed #5126c7;
 * public pages keep their #5126c7 hover.
 */
export const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-medium text-sm outline-none transition-[box-shadow,transform,background-color,border-color,color] duration-(--duration-fast) ease-standard before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-55 data-loading:select-none data-loading:text-transparent active:not-disabled:scale-[0.98] motion-reduce:active:not-disabled:scale-100 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default: "h-control-md px-[calc(--spacing(3.5)-1px)]",
        icon: "size-control-md",
        "icon-lg": "size-control-lg [&_svg:not([class*='size-'])]:size-5",
        "icon-sm": "size-control-sm",
        "icon-xl":
          "size-12 [&_svg:not([class*='size-'])]:size-5",
        "icon-xs":
          "size-7 rounded-md before:rounded-[calc(var(--radius-md)-1px)] not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-control-lg px-[calc(--spacing(4.5)-1px)] text-[0.9375rem] [&_svg:not([class*='size-'])]:size-[1.125rem]",
        sm: "h-control-sm gap-1.5 px-[calc(--spacing(3)-1px)]",
        xl: "h-12 px-[calc(--spacing(5)-1px)] text-base [&_svg:not([class*='size-'])]:size-5",
        xs: "h-7 gap-1 rounded-md px-[calc(--spacing(2)-1px)] text-xs before:rounded-[calc(var(--radius-md)-1px)] [&_svg:not([class*='size-'])]:size-3.5",
        md: "h-control-md px-[calc(--spacing(3.5)-1px)]",
      },
      variant: {
        default:
          "ui-btn-default border-transparent bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_0_#0000)] hover:bg-[var(--button-hover,#5126c7)] active:bg-[#5126c7] data-pressed:bg-[#5126c7] *:data-[slot=button-loading-indicator]:text-white",
        primary:
          "ui-btn-primary border-transparent bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_1px_2px_rgba(33,26,53,0.12))] hover:bg-[var(--button-hover,#5126c7)] active:bg-[#5126c7] data-pressed:bg-[#5126c7] *:data-[slot=button-loading-indicator]:text-white [:disabled,:active,[data-pressed]]:shadow-none",
        gradient:
          "ui-btn-gradient border-transparent bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_6px_18px_-10px_rgba(104,56,239,0.8))] hover:bg-[#5126c7] data-pressed:bg-[#5126c7] *:data-[slot=button-loading-indicator]:text-white [:disabled,:active,[data-pressed]]:shadow-none",
        destructive:
          "ui-btn-destructive border-transparent bg-[#c52b36] text-white hover:bg-[#ab232d] data-pressed:bg-[#951f28] *:data-[slot=button-loading-indicator]:text-white",
        "destructive-outline":
          "ui-btn-destructive-outline border-destructive/45 bg-card text-destructive-foreground hover:border-destructive/70 hover:bg-destructive/[0.06] data-pressed:bg-destructive/10 *:data-[slot=button-loading-indicator]:text-destructive-foreground",
        ghost:
          "border-transparent text-strong hover:bg-state-hover data-pressed:bg-state-active *:data-[slot=button-loading-indicator]:text-foreground",
        link: "border-transparent text-brand-300 underline-offset-4 hover:underline data-pressed:underline *:data-[slot=button-loading-indicator]:text-foreground",
        outline:
          "ui-btn-outline border-control bg-card text-strong shadow-[var(--outline-shadow,0_1px_1px_rgba(33,26,53,0.04))] hover:border-field-hover/60 hover:bg-state-hover data-pressed:bg-state-active *:data-[slot=button-loading-indicator]:text-foreground [:disabled,:active,[data-pressed]]:shadow-none dark:shadow-none",
        subtle:
          "border-transparent bg-surface-secondary text-strong hover:bg-state-active data-pressed:bg-state-active *:data-[slot=button-loading-indicator]:text-foreground",
        ai: "ui-btn-ai border-brand-soft bg-brand-subtle text-brand-pressed hover:border-[#d9ccff] dark:hover:border-border hover:bg-brand-soft data-pressed:bg-brand-soft dark:text-brand-200 *:data-[slot=button-loading-indicator]:text-brand-pressed dark:*:data-[slot=button-loading-indicator]:text-brand-200",
        secondary:
          "ui-btn-secondary border-transparent bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--primary)_14%)] data-pressed:bg-[color-mix(in_oklab,var(--secondary),var(--primary)_22%)] *:data-[slot=button-loading-indicator]:text-secondary-foreground",
      },
    },
  },
);

export type ButtonVariant = NonNullable<
  VariantProps<typeof buttonVariants>["variant"]
>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export function resolvedButtonSize(
  size: ButtonSize | undefined,
  iconOnly: boolean | undefined,
): ButtonSize | undefined {
  if (!iconOnly) return size === "md" ? "default" : size;
  if (size === "sm" || size === "icon-sm" || size === "xs") return "icon-sm";
  if (size === "lg" || size === "xl" || size === "icon-lg") return "icon-lg";
  return "icon";
}

export function buttonClasses({
  variant = "secondary",
  size = "default",
  iconOnly = false,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconOnly?: boolean;
  className?: string;
}): string {
  return cn(
    buttonVariants({
      variant,
      size: resolvedButtonSize(size, iconOnly),
      className,
    }),
  );
}
