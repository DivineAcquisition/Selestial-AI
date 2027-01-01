/**
 * A page that moved sends people on with everything their link named. A redirect that drops the query turns "Open the visit"
 * into a page about nothing in particular (December 31, 2026: every visit link in an alert email did).
 */
import { redirect } from "next/navigation";

import { forwardTo } from "./forward-to";

export type PageQuery = Promise<Record<string, string | string[] | undefined>>;

export async function forward(to: string, query: PageQuery): Promise<never> {
  redirect(forwardTo(to, await query));
}
