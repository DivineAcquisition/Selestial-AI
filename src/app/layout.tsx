import type { Metadata, Viewport } from "next";

import { APP_NAME, SITE_ORIGIN } from "@/lib/constants";
import { geistMono, interDisplay } from "@/lib/fonts";
import { SITE_DESCRIPTION, TAGLINE } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";
import { GhlChatWidget } from "@/components/marketing/ghl-chat-widget";
import { THEME_SCRIPT } from "@/components/theme/script";

import "./globals.css";

/** "The AI operating platform for cleaning companies", without the full stop. */
const TITLE = TAGLINE.replace(/\.$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  applicationName: APP_NAME,
  title: { default: `${APP_NAME} · ${TITLE}`, template: `%s · ${APP_NAME}` },
  description: SITE_DESCRIPTION,
  formatDetection: { telephone: false },
  robots: { index: true, follow: true },
  openGraph: { siteName: APP_NAME, locale: "en_US", type: "website", title: `${APP_NAME} · ${TITLE}`, description: SITE_DESCRIPTION },
  // The share image is src/app/opengraph-image.tsx; X shows it large.
  twitter: { card: "summary_large_image", title: `${APP_NAME} · ${TITLE}`, description: SITE_DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The workspace's theme script may add `dark` to <html> before React hydrates (src/components/theme/script.ts).
    <html lang="en" className={cn(interDisplay.variable, geistMono.variable)} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
        {/* Public marketing pages only. Remove this line, or set NEXT_PUBLIC_GHL_CHAT_WIDGET=off, to take the chat widget off. */}
        <GhlChatWidget />
      </body>
    </html>
  );
}
