/**
 * The frame of the weekly updates (docs/releases/00-runbook.md, "The updates page"): Selestial's name, the way to the
 * guides and the workspace, and nothing else. No sign-in, no trackers, no account data.
 */
import { Logo } from "@/components/brand/logo";
import { FooterTown, footerSky } from "@/components/marketing/town-art";
import { updatesLink } from "@/lib/updates";
import { cn } from "@/lib/utils";

export const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function UpdatesFrame({ children, name = "Updates", home = updatesLink("/updates") }: { children: React.ReactNode; /** The status page uses the same frame, under its own name. */ name?: string; home?: string }) {
  const links = [
    { label: "Guides", href: updatesLink("/using-selestial") },
    { label: "Help & Support", href: updatesLink("/app/help") },
  ];
  return (
    <div data-site-glass className="glass-canvas flex min-h-screen flex-col">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:inline-flex focus:h-9 focus:items-center focus:rounded-lg focus:bg-primary focus:px-3.5 focus:text-[13px] focus:font-medium focus:text-primary-foreground">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 glass-bar border-b">
        <div className="mx-auto flex h-14 max-w-[1080px] items-center gap-3 px-4 sm:px-8">
          <a href={home} className={cn("flex shrink-0 items-center gap-2 rounded-md", focusRing)} aria-label={`Selestial ${name.toLowerCase()}`}>
            <Logo className="[&_svg:first-child]:h-6" />
            <span className="rounded-md bg-brand-950 px-1.5 py-0.5 text-xs font-semibold text-brand-300">{name}</span>
          </a>
          <nav aria-label="More from Selestial" className="ml-auto flex items-center gap-1 text-sm font-medium">
            {links.map((link) => (
              <a key={link.href} href={link.href} className={cn("hidden h-9 items-center rounded-lg px-2.5 text-muted-foreground hover:text-strong sm:inline-flex", focusRing)}>
                {link.label}
              </a>
            ))}
            <a href={updatesLink("/app")} className={cn("inline-flex h-9 items-center icon-gradient rounded-lg px-3", focusRing)}>
              Open Selestial
            </a>
          </nav>
        </div>
      </header>
      <main id="content" tabIndex={-1} className="mx-auto w-full max-w-[1080px] flex-1 px-4 py-10 outline-none sm:px-8 sm:py-14">
        {children}
      </main>
      <footer className={cn("border-t border-border", footerSky)}>
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-sm text-muted-foreground sm:px-8">
          <span>© Selestial</span>
          {[...links, { label: "Developer changes", href: updatesLink("/changelog?audience=developers") }, { label: "Privacy", href: updatesLink("/privacy") }].map((link) => (
            <a key={link.href} href={link.href} className={cn("rounded-sm hover:text-strong", focusRing)}>
              {link.label}
            </a>
          ))}
        </div>
        <FooterTown />
      </footer>
    </div>
  );
}
