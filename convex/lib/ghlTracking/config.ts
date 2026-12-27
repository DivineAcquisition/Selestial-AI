/**
 * Credentials for Selestial's own funnel tracking location. Separate from the retired prospect CRM
 * (`GHL_PRIVATE_INTEGRATION_TOKEN`, `GHL_LOCATION_ID`) so turning tracking on cannot revive that sync,
 * and from a cleaning company's HighLevel app.
 *
 *   GHL_TRACKING_TOKEN         Private Integration token for the tracking sub-account
 *   GHL_TRACKING_LOCATION_ID   that sub-account's location id (lD4QK8YDVqL9cLDI2xKI)
 *
 * Nothing is sent unless both are set. The presenter demo and the sandbox never send.
 */
import { isPresenterDemo, isSandbox } from "../presenter/identity";
import type { GhlConfig } from "../prospects/ghl";

export function ghlTrackingConfig(env: Record<string, string | undefined> = process.env): GhlConfig | null {
  const token = env.GHL_TRACKING_TOKEN?.trim();
  const locationId = env.GHL_TRACKING_LOCATION_ID?.trim();
  if (!token || token.length < 20 || !locationId || !/^[A-Za-z0-9]{8,64}$/.test(locationId)) return null;
  return { token, locationId };
}

/** Whether this backend may add a tracking row. Delivery still waits for the credentials above. */
export function mayRecordGhlTracking(): boolean {
  return !isPresenterDemo() && !isSandbox();
}

let transportForTests: typeof fetch | null = null;

/** Tests swap in a stand-in. Production always uses fetch. */
export function setGhlTrackingTransportForTests(transport: typeof fetch | null): void {
  transportForTests = transport;
}

export function ghlTrackingTransport(): typeof fetch {
  return transportForTests ?? fetch;
}
