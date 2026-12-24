"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { KeyIcon, MoonIcon, PlayCircle, SignOutIcon } from "@/components/icons";
import { saveTheme, useDarkTheme } from "@/components/theme/preferences";
import { clearLocalDrafts } from "@/lib/app/local-drafts";
import { TUTORIAL_DEMO_EMAIL, TUTORIAL_DEMO_NAME, tutorialDemoEnabled } from "@/lib/app/tutorial-demo";
import { AUTH } from "@/lib/auth/routes";
import { forgetLiveChat } from "@/lib/live-chat/config";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "")).toUpperCase() || "?";
}

/** Signing out ends the session and leaves the workspace at once: the page is replaced, not kept in history. */
export function useSignOut() {
  const { signOut } = useClerk();
  return () => {
    // Unsaved drafts kept in this browser leave with the person; a failed save's edits stay in their account.
    try {
      clearLocalDrafts(window.localStorage);
    } catch {
      // Storage this browser won't open holds no drafts either.
    }
    // So does their live chat with us, so the next person on this browser never sees it.
    forgetLiveChat();
    return signOut({ redirectUrl: `${AUTH.login}?reason=signed_out` });
  };
}

/** The account button while a tutorial is recorded locally. It never calls the sign-in service. */
function DemoUserMenu() {
  return (
    <div className="relative">
      <button type="button" className="icon-gradient flex size-9 items-center justify-center rounded-full text-xs font-semibold" aria-label={`Account menu for ${TUTORIAL_DEMO_NAME}`}>
        <span aria-hidden>{initials(TUTORIAL_DEMO_NAME)}</span>
      </button>
      <span className="sr-only">{TUTORIAL_DEMO_EMAIL}</span>
    </div>
  );
}

/** Who is signed in, with the way to security settings and the way out. */
export function UserMenu() {
  if (tutorialDemoEnabled()) return <DemoUserMenu />;
  return <ClerkUserMenu />;
}

function ClerkUserMenu() {
  const { user } = useUser();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const dark = useDarkTheme();

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const email = user?.primaryEmailAddress?.emailAddress ?? "";
  const name = user?.fullName?.trim() || email || "Account";
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="icon-gradient flex size-9 items-center justify-center rounded-full text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <span aria-hidden>{initials(name)}</span>
        <span className="sr-only">Account menu for {name}</span>
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-popover mt-2 w-64 rounded-xl border border-border bg-card p-1.5 shadow-lg">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium text-strong">{name}</p>
            {email && email !== name ? <p className="truncate text-xs text-muted-foreground">{email}</p> : null}
          </div>
          <div className="my-1 h-px bg-border" />
          <Link role="menuitem" href="/app/settings/security" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-strong hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            <KeyIcon className="size-4 text-muted-foreground" aria-hidden />
            Security
          </Link>
          <Link role="menuitem" href="/app/help" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-strong hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            <PlayCircle className="size-4 text-muted-foreground" aria-hidden />
            Help &amp; Support
          </Link>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dark}
            onClick={() => saveTheme(dark ? "light" : "dark")}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-strong hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
          >
            <MoonIcon className="size-4 text-muted-foreground" aria-hidden />
            <span className="flex-1">Dark theme</span>
            <span
              aria-hidden
              className={`relative inline-flex h-4.5 w-8 shrink-0 rounded-full transition-colors ${dark ? "bg-brand-500" : "bg-overlay/15"}`}
            >
              <span className={`absolute top-0.5 size-3.5 rounded-full bg-white shadow-sm transition-transform ${dark ? "translate-x-4" : "translate-x-0.5"}`} />
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              void signOut();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-strong hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground"
          >
            <SignOutIcon className="size-4 text-muted-foreground" aria-hidden />
            {leaving ? "Signing out" : "Sign out"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
