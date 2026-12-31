"use client";

import { useEffect, useId, useState } from "react";

import { AlertTriangle, Check, CircleCheckIcon, Eye, EyeOffIcon, Loader } from "@/components/icons";
import type { Requirement } from "@/lib/auth/password";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/selection";

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "id">;

/** A labelled field. The label is always visible, and an error is tied to the input and announced. */
export function TextField({ label, error, hint, trailing, ...props }: InputProps & { label: string; error?: string | null; hint?: React.ReactNode; trailing?: React.ReactNode }) {
  const id = useId();
  const described = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-strong">
          {label}
        </label>
        {trailing}
      </div>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={described} {...props} className={cn("auth-input", props.className)} />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-destructive-foreground">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A password field with a show and hide control. What is typed is never trimmed or altered. */
export function PasswordField({ label, error, hint, trailing, ...props }: InputProps & { label: string; error?: string | null; hint?: React.ReactNode; trailing?: React.ReactNode }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const described = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-strong">
          {label}
        </label>
        {trailing}
      </div>
      <div className="relative">
        <input id={id} type={shown ? "text" : "password"} aria-invalid={error ? true : undefined} aria-describedby={described} spellCheck={false} autoCapitalize="none" autoCorrect="off" {...props} className={cn("auth-input pr-12", props.className)} />
        <button
          type="button"
          onClick={() => setShown((value) => !value)}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute inset-y-1 right-1 flex w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-[#6838ef]"
        >
          {shown ? <EyeOffIcon className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
          <span className="sr-only">{shown ? "Hide password" : "Show password"}</span>
        </button>
      </div>
      {hint ? (
        <div id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </div>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-destructive-foreground">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The six-digit code from an email, as six stops on one line. There is one real input, laid over the stops, so a browser
 * or phone can fill it in from the message, pasting works, and a screen reader meets an ordinary field. The number pad
 * and the caret are its own; the stops only show what is in it.
 */
export function CodeField({ label = "Code", error, hint, value, onChange, disabled, autoFocus, showLabel = false }: { label?: string; /** Where no heading says what the code is. */ showLabel?: boolean; error?: string | null; hint?: React.ReactNode; value: string; onChange: (value: string) => void; disabled?: boolean; autoFocus?: boolean }) {
  const id = useId();
  const described = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid justify-items-center gap-3">
      <label htmlFor={id} className={showLabel ? "text-sm font-medium text-strong" : "sr-only"}>
        {label}
      </label>
      <div className="group relative w-full max-w-[25rem]">
        <span aria-hidden className="absolute inset-x-6 top-1/2 h-1 -translate-y-1/2 rounded-full bg-brand-500/20">
          <span className="block h-full rounded-full bg-brand-500 transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${(Math.max(0, value.length - 1) / 5) * 100}%` }} />
        </span>
        <span aria-hidden className={cn("relative flex justify-between", disabled && "opacity-60")}>
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              className={cn(
                "grid size-12 place-items-center rounded-full border-[3px] bg-card text-xl font-semibold tabular-nums transition-colors motion-reduce:transition-none sm:size-14 sm:text-2xl",
                error ? "border-red-600 text-destructive-foreground" : i < value.length ? "border-brand-500 text-strong" : "border-brand-500/30 text-transparent",
                i === Math.min(value.length, 5) && !error && "group-focus-within:border-brand-500 group-focus-within:ring-4 group-focus-within:ring-brand-500/15",
              )}
            >
              {value[i] ?? ""}
            </span>
          ))}
        </span>
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          disabled={disabled}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          className="absolute inset-0 size-full cursor-text bg-transparent text-[16px] text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-not-allowed"
        />
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start justify-center gap-1.5 text-sm font-medium text-destructive-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="text-center text-sm leading-relaxed text-balance text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** The password rules, each with a mark and words, so nothing depends on colour alone. */
export function Requirements({ rows, extra }: { rows: Requirement[]; extra?: string }) {
  return (
    <ul className="grid gap-1">
      {rows.map((row) => (
        <li key={row.key} className={cn("flex items-center gap-1.5", row.met ? "text-emerald-700 dark:text-success-foreground" : "text-muted-foreground")}>
          <span className={cn("flex size-3.5 shrink-0 items-center justify-center rounded-full border", row.met ? "border-emerald-600 bg-emerald-600 text-white" : "border-[#b9c0cf]")} aria-hidden>
            {row.met ? <Check className="size-2.5" /> : null}
          </span>
          <span>
            {row.label}
            <span className="sr-only">{row.met ? " (met)" : " (not met yet)"}</span>
          </span>
        </li>
      ))}
      {extra ? <li className="pl-5 text-muted-foreground">{extra}</li> : null}
    </ul>
  );
}

/**
 * Agreement to the Terms and the Privacy Policy, ticked by the person themselves (never pre-ticked).
 * The documents open in a new tab, so what is typed in the form is not lost.
 */
export function ConsentField({ checked, onChange, disabled }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  const link = "rounded font-medium text-[#5126c7] underline underline-offset-4 hover:text-[#3f1ca3] dark:text-brand-300 dark:hover:text-brand-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
  return (
    <div className="flex items-start gap-2.5 py-1">
      <Checkbox
        id={id}
        name="legal-accepted"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(checked) => onChange(checked)}
        required
        className="mt-0.5 shrink-0 border-[#b9c0cf] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]" />
      <label htmlFor={id} className="cursor-pointer text-sm leading-relaxed text-[#475467] dark:text-muted-foreground">
        I agree to Selestial&rsquo;s{" "}
        <a href="/terms" target="_blank" rel="noopener" className={link}>
          Terms of Service
          <span className="sr-only"> (opens in a new tab)</span>
        </a>{" "}
        and{" "}
        <a href="/privacy" target="_blank" rel="noopener" className={link}>
          Privacy Policy
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        .
      </label>
    </div>
  );
}

/** The main button of a form. While the request runs it is disabled, so it cannot be sent twice. */
export function SubmitButton({ busy, children, busyLabel, disabled, needs }: { busy: boolean; children: React.ReactNode; busyLabel: string; disabled?: boolean; /** What is still missing, said under the button while it is off. Null once nothing is; the line keeps its height, so nothing jumps. */ needs?: string | null }) {
  const id = useId();
  const button = (
    <button
      type="submit"
      disabled={busy || disabled}
      aria-describedby={needs && !busy ? id : undefined}
      aria-busy={busy}
      className="auth-main icon-gradient relative flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#5126c7]/40 px-4 text-[15px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_-14px_rgba(104,56,239,0.9)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:cursor-not-allowed disabled:shadow-none"
    >
      {busy ? <Loader className="size-4 animate-spin" aria-hidden /> : null}
      {busy ? busyLabel : children}
    </button>
  );
  if (needs === undefined) return button;
  return (
    <div className="grid gap-1.5">
      {button}
      <p id={id} className="min-h-4 text-center text-xs text-muted-foreground">
        {busy ? null : needs}
      </p>
    </div>
  );
}

/** A quieter button, for a second action such as sending a code again. */
export function QuietButton({ children, onClick, disabled, type = "button", plain = false }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; type?: "button" | "submit"; /** Words only, for something few people need. */ plain?: boolean }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={plain ? "auth-plain flex min-h-11 w-full items-center justify-center rounded-lg text-sm font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline" : "auth-second flex h-11 w-full items-center justify-center gap-2 glass-button rounded-lg px-4 text-[15px] font-medium text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:cursor-not-allowed disabled:text-muted-foreground"}
    >
      {children}
    </button>
  );
}

/** The result of a submission. It is announced to screen readers, and has an icon as well as a colour. */
export function Notice({ tone, children, title }: { tone: "error" | "success" | "info"; children: React.ReactNode; title?: string }) {
  const look = { error: "border-red-200 bg-red-50 text-red-800 dark:border-destructive/40 dark:bg-destructive/10 dark:text-destructive-foreground", success: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-success/40 dark:bg-success/10 dark:text-success-foreground", info: "border-[#d9cfff] bg-[#eee8ff] text-[#3f1d9e] dark:border-border dark:bg-brand-soft dark:text-brand-200" }[tone];
  const Icon = tone === "success" ? CircleCheckIcon : AlertTriangle;
  return (
    <div role={tone === "error" ? "alert" : "status"} aria-live={tone === "error" ? "assertive" : "polite"} className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-relaxed", look)}>
      {tone === "info" ? <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-current" aria-hidden /> : <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

/**
 * A wait before something can be asked for again, such as a new code. The end time is kept in the
 * browser tab, so reloading the page does not reset it. The service applies its own limits as well.
 */
export function useCooldown(key: string, seconds: number) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const read = () => {
      let until = 0;
      try {
        until = Number(window.sessionStorage.getItem(key) ?? 0);
      } catch {
        until = 0;
      }
      setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    };
    read();
    const timer = window.setInterval(read, 1000);
    return () => window.clearInterval(timer);
  }, [key]);
  const start = () => {
    try {
      window.sessionStorage.setItem(key, String(Date.now() + seconds * 1000));
    } catch {
      // Without storage the wait lasts until the page is reloaded.
    }
    setLeft(seconds);
  };
  return { left, start };
}
