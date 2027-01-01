/**
 * What a person asked, out of what an agent is given to work from (start.ts). An agent's goal opens with Selestial's own words to
 * it, the conversation so far and the records attached; someone reading what the agent did sees only the words that were theirs.
 */
export const LABELS = { task: "The task", message: "Their new message" } as const;

const ASKED = new RegExp(`(?:^|\\n\\n)(?:${Object.values(LABELS).join("|")}):\\n([\\s\\S]*)$`);
const TO_THE_AGENT = /^(Selestial AI, the company's assistant, handed you|You are talking with )/;

export function askedOf(goal: string): string {
  return TO_THE_AGENT.test(goal) ? (ASKED.exec(goal)?.[1].trim() || "A chat with the agent.") : goal;
}
