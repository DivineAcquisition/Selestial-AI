/**
 * Chat's tools for what the company has connected: payments, texting, inboxes, Google, HighLevel, Quo and the books. It reads
 * what Settings › Connected apps reads (lib/integrationState.ts), so both say the same. Signing in to another service is the
 * Owner's own step in that service's window, so chat says what is missing and gives the button that opens it.
 */
import type { Reason } from "../integrationHealth";
import { integrationStates } from "../integrationState";
import { INTEGRATION_IDS, INTEGRATION_PLACES, type IntegrationId } from "../integrations";
import { when } from "./describe";
import { choice } from "./recordTools";
import { attempt, perform } from "./screens";
import type { ChatTool, Outcome } from "./tools";

const ALL_APPS = { href: "/app/settings/connected-apps", label: "Connected apps" };

/** What is left to do for one that isn't working, and the button that does it. */
const NEXT: Record<Exclude<Reason, "connected">, { step: string; button: (name: string) => string }> = {
  not_offered: { step: "Selestial hasn't switched this on for the company yet. Nothing the company does will connect it; Selestial support can say when.", button: (name) => `See ${name}` },
  provider_unavailable: { step: "It can't be reached or offered right now. Try again later.", button: (name) => `See ${name}` },
  not_connected: { step: "The Owner connects it: the button opens its setup, and they sign in to their own account there.", button: (name) => `Connect ${name}` },
  reconnect: { step: "Its access ended. The Owner reconnects it with the button and the same account.", button: (name) => `Reconnect ${name}` },
  permission_removed: { step: "Access to something it reads was removed. The Owner gives it again from the button.", button: (name) => `Fix ${name}` },
  choose_resources: { step: "It is signed in. The Owner still has to choose what Selestial may use.", button: (name) => `Finish ${name}` },
  setup_incomplete: { step: "Its setup was started and isn't finished.", button: (name) => `Finish ${name}` },
  needs_attention: { step: "It is connected and isn't working fully. Its page says what is wrong.", button: (name) => `Check ${name}` },
};

export const INTEGRATION_TOOLS: ChatTool[] = [
  {
    name: "list_integrations",
    label: "Checking your connected apps",
    description:
      "Every service the company can connect (Stripe, Square, Gmail, Google Calendar, Drive, Sheets, Ads and Business Profile, the business texting number, Quo, HighLevel, QuickBooks and more): whether it is connected, whether it is working, what is left to do and by whom. Give `app` for one of them, and the person gets the button that connects or fixes it. Call it whenever they ask to connect, reconnect or disconnect something, whether something is connected, or why something from another service isn't arriving.",
    kind: "read",
    minimumRole: "office",
    area: "admin",
    input: { type: "object", properties: { app: { ...choice("Only this one.", INTEGRATION_IDS), optional: true } } },
    run: async (ctx, args): Promise<Outcome> => {
      const states: Partial<Record<IntegrationId, Awaited<ReturnType<typeof integrationStates>>[keyof Awaited<ReturnType<typeof integrationStates>>]>> = await integrationStates(ctx, ctx.company._id);
      const asked = await ctx.db.query("integrationRequests").withIndex("by_company_integration", (q) => q.eq("companyId", ctx.company._id)).take(100);
      const rows = INTEGRATION_IDS.map((id) => {
        const { name } = INTEGRATION_PLACES[id];
        const state = states[id];
        if (!state) return { id, name, standing: "not_built" as const, words: "Selestial doesn't offer this yet.", next: asked.some((row) => row.integrationId === id) ? "The Owner already asked Selestial for it. No date is promised." : "The Owner can ask Selestial for it with request_integration. No date is promised." };
        const working = state.reason === "connected";
        return {
          id, name,
          standing: working ? ("connected" as const) : ["not_connected", "not_offered", "provider_unavailable"].includes(state.reason) ? ("not_connected" as const) : ("needs_attention" as const),
          account: state.detail,
          words: state.evidence.words,
          ...(state.evidence.lastSuccessAt ? { lastWorked: when(state.evidence.lastSuccessAt, ctx.company.timezone) } : {}),
          ...(state.evidence.lastError ? { lastError: state.evidence.lastError } : {}),
          ...(working ? {} : { next: NEXT[state.reason as keyof typeof NEXT].step }),
          ...(state.notice ? { meanwhile: state.notice.body } : {}),
        };
      });
      const note = "Only the Owner connects, reconnects or disconnects a service, by signing in to it themselves. \"Connected\" isn't proof that it works: repeat the words given.";
      const one = args.app as IntegrationId | undefined;
      if (one) {
        const row = rows.find((item) => item.id === one)!;
        const reason = states[one]?.reason;
        const button = !reason ? "Connected apps" : reason === "connected" ? `Open ${row.name}` : NEXT[reason].button(row.name);
        return { status: "done", summary: `${row.name}: ${row.words}`, data: { ...row, youCanConnectIt: ctx.role === "owner", note }, link: { href: INTEGRATION_PLACES[one].href, label: button } };
      }
      const connected = rows.filter((row) => row.standing === "connected");
      const waiting = rows.filter((row) => row.standing === "needs_attention");
      return {
        status: "done",
        summary: [connected.length ? `Connected: ${connected.map((row) => row.name).join(", ")}` : "Nothing is connected yet", waiting.length ? `needs attention: ${waiting.map((row) => row.name).join(", ")}` : null].filter(Boolean).join("; "),
        data: { connected, needsAttention: waiting, notConnected: rows.filter((row) => row.standing === "not_connected"), notBuiltYet: rows.filter((row) => row.standing === "not_built").map((row) => ({ id: row.id, name: row.name, next: row.next })), youCanConnectThem: ctx.role === "owner", note },
        link: ALL_APPS,
      };
    },
  },
  {
    name: "request_integration",
    label: "Asking Selestial for an integration",
    description: "Tell Selestial that the company wants a service it doesn't connect to yet (list_integrations says which are not built). Records the Owner's interest once; no date is promised.",
    kind: "write",
    minimumRole: "owner",
    area: "admin",
    input: { type: "object", properties: { app: choice("The service, by its id from list_integrations.", INTEGRATION_IDS) } },
    run: (ctx, args) =>
      attempt(async () => {
        const { name } = INTEGRATION_PLACES[args.app as IntegrationId];
        const done = await perform(ctx, "integrations.request", { integrationId: args.app as string });
        return { status: "done", summary: done.repeated ? `You had already asked for ${name}` : `Asked Selestial for ${name}`, data: { app: args.app, alreadyAsked: done.repeated, note: "No date is promised." }, link: ALL_APPS };
      }),
  },
];
