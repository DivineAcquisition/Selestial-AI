/**
 * Hand-offs to the web app for this backend, for what the phone doesn't do yet (account creation, onboarding steps,
 * settings). Opened in the system browser sheet. A URL here never carries a token or a person's data.
 */
import * as WebBrowser from "expo-web-browser";

import { CONFIG } from "./env";

export function webAvailable(): boolean {
  return CONFIG.webOrigin.length > 0;
}

export async function openWeb(path: string): Promise<void> {
  if (!webAvailable()) return;
  const safe = path.startsWith("/") ? path : `/${path}`;
  await WebBrowser.openBrowserAsync(`${CONFIG.webOrigin}${safe}`, { dismissButtonStyle: "close", readerMode: false });
}
