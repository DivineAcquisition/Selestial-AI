/**
 * Where a workflow opens. The five workflows Selestial built are edited on their agent's own screen; every address a
 * person may have saved for one (its chat name, its key) leads there and keeps what the address carried.
 */
export const BUILT_IN_WORKFLOWS: Record<string, { key: string; path: string; hash: string }> = {
  callout_cover: { key: "dispatch.callout_cover", path: "/app/agents/dispatch/playbook", hash: "workflows" },
  quote_follow_up: { key: "sales.quote_follow_up", path: "/app/agents/sales/playbook", hash: "workflows" },
  application_reminders: { key: "recruiter.application_reminders", path: "/app/agents/recruiter/playbook", hash: "workflows" },
  complaint_handling: { key: "care.complaint_handling", path: "/app/agents/customer-care/care-setup", hash: "workflows" },
  return_offers: { key: "retention.return_offers", path: "/app/agents/retention/playbook", hash: "workflows" },
};

type Query = Record<string, string | string[] | undefined>;

function queryOf(query: Query): string {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) out.append(key, one);
  const text = out.toString();
  return text ? `?${text}` : "";
}

/** The editor of a workflow Selestial built, by its name or key, or null for one the company made. */
export function builtInWorkflowHref(id: string, query: Query = {}): string | null {
  const row = BUILT_IN_WORKFLOWS[id] ?? Object.values(BUILT_IN_WORKFLOWS).find((one) => one.key === id);
  return row ? `${row.path}${queryOf(query)}#${row.hash}` : null;
}

export const WORKFLOWS_PATH = "/app/workflows";
export const workflowHref = (id: string, query: Query = {}) => `${WORKFLOWS_PATH}/${encodeURIComponent(id)}${queryOf(query)}`;

/** The hub's address with the state it was left in. Only our own path is accepted, so a link can never send someone elsewhere. */
export function hubReturn(value: string | null | undefined): string {
  return value && (value === WORKFLOWS_PATH || value.startsWith(`${WORKFLOWS_PATH}?`)) ? value : WORKFLOWS_PATH;
}
