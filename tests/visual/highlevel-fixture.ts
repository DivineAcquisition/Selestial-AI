/** HighLevel's settings page (convex/highlevel.ts overview), made up in the shapes the backend answers in. `state`: reading (default) or ready. */
const T = Date.UTC(2026, 11, 3, 15, 0);

const agents = [
  { agent: "sales", name: "Sales", gets: "New inquiries and leads' replies.", today: "messages" },
  { agent: "dispatch", name: "Dispatch", gets: "Schedule requests, running-late and access notes about visits.", today: "texts" },
  { agent: "quality", name: "Quality", gets: "Complaints and evidence about visits, including call transcriptions.", today: "acts" },
  { agent: "recruiter", name: "Recruiter", gets: "Applicants' and candidates' messages only, never clients'.", today: "recorded" },
];

export function highLevelAnswers(params: URLSearchParams): Record<string, unknown> {
  const ready = params.get("state") === "ready";
  const authorization = { state: "ok", words: "HighLevel allows Selestial to read what you chose." };
  return {
    "highlevel:overview": {
      available: true, canManage: true, agents,
      connection: {
        status: "connected", problem: null, recordsProblem: null, locationName: "Harbor Clean", readOnlyGrant: false, canRecheck: true, connectedAt: T, lastSuccessAt: T,
        capabilities: { messages: "available", calls: "available", transcripts: "unknown", contacts: "available", opportunities: "available", appointments: "available", webhooks: "available", send: "not_used" },
        setup: { opportunities: true, appointments: true, history: "30_days", records: true, agents: ["sales", "dispatch", "quality"], activatedAt: T },
        history: { state: ready ? "done" : "running", read: ready ? 1_240 : 400 },
        contactsToReview: 0,
        texting: { numbers: [{ number: "+15125550150", name: "Main line", main: true }], from: "+15125550150", textFrom: null, always: false, carries: "highlevel" },
        readiness: ready
          ? { status: "ready", label: "Ready for agents", words: "Agents have everything you chose to share.", authorization, synchronization: { state: "current", words: "Everything you chose has been read: 1,240 messages.", read: 1_240, from: T }, agents: { state: "ready", words: "Sales, Dispatch and Quality use it." } }
          : { status: "reading_history", label: "Reading history", words: "Agents answer new messages, and are told earlier ones are still being read.", authorization, synchronization: { state: "reading", words: "Reading earlier conversations: 400 messages so far.", read: 400, from: T }, agents: { state: "partly", words: "Agents know the earlier conversations aren't all here yet." } },
      },
    },
    "highlevelContacts:toReview": [],
    "highlevelMirror:writes": null,
  };
}
