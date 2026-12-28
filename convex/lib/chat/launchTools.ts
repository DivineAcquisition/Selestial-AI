/** Chat reading the launch: what is live, what waits and for whom, and the links to send. It starts and changes nothing. */
import { statusOf } from "../launch/status";
import type { ChatTool, Outcome } from "./tools";

export const LAUNCH_TOOLS: ChatTool[] = [
  {
    name: "launch_status",
    label: "Checking your launch",
    description:
      "Where the company's launch stands, from its own records: the public booking and application links that open, the tested customer support address, and for each part (services, agreements, booking pages, hiring, workflows, quality, care, dispatch, repeat business, marketing, Prospector) what is ready, what isn't, why, and who can sort it out. Read this for questions like what is live, what link to send, or what is left to set up. Say a link or address only if it is in the answer. Published, running, sent and delivered are different things: repeat the words given. Reviewing and approving happens on the launch page, never here.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: {} },
    run: async (ctx): Promise<Outcome> => {
      const status = await statusOf(ctx, ctx.company, ctx.role);
      const link = { href: "/app/setup/launch", label: status ? "Open your launch" : "Review and launch" };
      if (!status) return { status: "done", summary: "Nothing has been launched yet.", data: { launched: false, next: "The Owner reviews and approves on the launch page." }, link };
      return {
        status: "done",
        summary: `${status.headline.title}: ${status.headline.rowsReady} of ${status.headline.rowsThatApply} parts ready.`,
        data: {
          launched: true, ready: status.headline.ready, checkedAt: new Date(status.checkedAt).toISOString(), links: status.publicLinks.filter((row) => row.open && row.url).map((row) => ({ what: row.title, url: row.url, ...(row.message ? { post: row.message } : {}) })), supportAddress: status.support,
          parts: status.rows.filter((row) => row.items.length).map((row) => ({ part: row.title, state: row.state, ready: row.ready, of: row.total, open: row.items.filter((item) => item.state !== "done" && item.state !== "private").slice(0, 8).map((item) => ({ what: item.title, state: item.stateWords, why: item.words, who: item.blocker?.who ?? null })) })),
        },
        link,
      };
    },
  },
];
