/**
 * Small values kept in the device keychain/keystore (expo-secure-store): the installation id and, per signed-in
 * person, the company and role they last opened. Session tokens are Clerk's, kept by its own token cache.
 */
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const INSTALLATION = "selestial.installation";
const keyFor = (userId: string) => `selestial.context.${userId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80)}`;

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random id for this app install, never derived from the device or the person. */
export async function installationId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(INSTALLATION);
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
  const fresh = base64url(Crypto.getRandomBytes(24));
  await SecureStore.setItemAsync(INSTALLATION, fresh);
  return fresh;
}

export type StoredContext = { kind: "office" | "cleaner"; companyId: string };

export async function storedContext(userId: string): Promise<StoredContext | null> {
  const raw = await SecureStore.getItemAsync(keyFor(userId));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StoredContext;
    return (value.kind === "office" || value.kind === "cleaner") && typeof value.companyId === "string" ? value : null;
  } catch {
    return null;
  }
}

export async function rememberContext(userId: string, value: StoredContext | null): Promise<void> {
  if (value) await SecureStore.setItemAsync(keyFor(userId), JSON.stringify(value));
  else await SecureStore.deleteItemAsync(keyFor(userId));
}
