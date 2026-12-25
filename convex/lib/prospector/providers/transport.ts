/**
 * The one way Prospector's provider adapters reach the network. Tests replace it with fixtures
 * (tests/prospectorFixtures.ts) and the presenter demo answers from its own fictional businesses; a fixture is never
 * presented as a real business.
 */
import { demoProspectorTransport } from "../../presenter/prospectorDemo";
import { presenterEnvironment } from "../../presenter/identity";

export type Transport = (url: string, init: RequestInit) => Promise<Response>;

let override: Transport | null = null;

export function setProspectorTransportForTests(transport: Transport | null): void {
  override = transport;
}

export async function providerFetch(url: string, init: RequestInit, timeoutMs = 20_000): Promise<Response> {
  if (override) return override(url, init);
  // The presenter demo reaches no provider: Prospector works from fictional .example businesses (lib/presenter/prospectorDemo.ts).
  if (presenterEnvironment().state === "demo") return demoProspectorTransport(url, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
