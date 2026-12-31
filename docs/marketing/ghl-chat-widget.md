# GoHighLevel chat widget

Temporary. Malik asked for the LeadConnector chat widget on the public marketing pages while the texting numbers are verified.

The snippet is loaded by `src/components/marketing/ghl-chat-widget.tsx`, mounted once from `src/app/layout.tsx`. The loader reads `data-widget-id` from that script tag, so the `src` and both `data-` attributes are exactly:

```html
<script src="https://widgets.leadconnectorhq.com/loader.js" data-resources-url="https://widgets.leadconnectorhq.com/chat-widget/loader.js" data-widget-id="6b3569784dc41ad87274deeb"></script>
```

**It waits for the visitor's cookie choice.** The component adds that script tag only after the visitor allows Advertising (`src/lib/consent`), so nothing is requested from LeadConnector before that. A visitor who declines, closes the banner or sends Global Privacy Control never gets it. Someone who accepted before December 30, 2026, when the chat was not listed, gets it only after saving their choice again in Cookie preferences. It is listed on the Cookies page and in Cookie preferences. When a visitor withdraws the choice, or moves to a page where it may not run, the page reloads without it.

Which pages show it is `ghlChatOnPage` in `src/lib/marketing/ghl-chat.ts`: the public marketing pages, the campaign pages, the demo pages, and the public partner program pages. It stays off the signed-in workspace (`/app`, `/work`, `/staff`, `/sales`), sign-in, the partner portal, the docs, the updates pages, and pages in a customer's own brand. Like every optional tool it also needs `trackingAllowedOn` (`src/lib/consent/pages.ts`): never on the privacy and security request forms, the demo video page, or an address that carries a token, email or contact id. The partner pages have no cookie banner, so it doesn't load there.

The site sets no Content-Security-Policy that would block `widgets.leadconnectorhq.com` or `services.leadconnectorhq.com`. `X-Frame-Options: DENY` stops other sites framing Selestial; it does not stop this page loading the widget.

## Take it off

Either:

1. Set `NEXT_PUBLIC_GHL_CHAT_WIDGET=off` on Vercel and redeploy, or
2. Remove `<GhlChatWidget />` from `src/app/layout.tsx`.

The presenter demo and the sandbox never load it.
