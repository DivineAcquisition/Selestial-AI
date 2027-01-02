import { InputNotice } from "@/lib/app/request-error";
/**
 * Google's file chooser (Drive Picker) for the Owner. The browser gets its own short-lived token from
 * Google Identity Services for drive.file only, with the same OAuth client as the server connection, so
 * a file picked here becomes readable by the company's Google connection. Selestial's stored
 * authorization never reaches the browser.
 *
 * Needs NEXT_PUBLIC_GOOGLE_CLIENT_ID, NEXT_PUBLIC_GOOGLE_PICKER_API_KEY and
 * NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER at build time. Without them nothing can be added: with the
 * drive.file scope Google lets Selestial use only files picked here (or files it made), so a pasted link
 * alone can never work. The page says the chooser is being set up instead of offering that path. A pasted
 * link is still useful with the chooser: it opens the chooser on that file, for the Owner to confirm.
 */
export type Picked = { id: string; name: string; mimeType: string };

type PickerConfig = { clientId: string; apiKey: string; appId: string };

/**
 * Null unless all three settings are there and look like what they claim to be. A value of the wrong kind (an
 * OAuth client secret, a project id instead of its number, a key pasted with quotes) makes Google's chooser open
 * on "The API developer key is invalid", which tells the Owner nothing: the page says the chooser is being set up
 * instead. A key of the right shape can still be refused by Google (wrong project, Picker API not enabled, or
 * restricted away from app.selestial.io): that is fixed in Google Cloud, not here.
 */
export function pickerConfig(env: Record<string, string | undefined> = {
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  NEXT_PUBLIC_GOOGLE_PICKER_API_KEY: process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY,
  NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER: process.env.NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER,
}): PickerConfig | null {
  const clientId = env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim();
  const apiKey = env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY?.trim();
  const appId = env.NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER?.trim();
  if (!clientId || !apiKey || !appId) return null;
  if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId)) return null;
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(apiKey)) return null;
  if (!/^[0-9]{6,20}$/.test(appId)) return null;
  // The client id starts with the project number: a key and client from different projects cannot work together.
  if (!clientId.startsWith(`${appId}-`)) return null;
  return { clientId, apiKey, appId };
}

/** A Drive file or folder id from a pasted link or id. Null when it does not look like one. */
export function driveIdFrom(input: string): string | null {
  const text = input.trim();
  const fromUrl = /\/(?:folders|d)\/([\w-]{10,})/.exec(text) ?? /[?&]id=([\w-]{10,})/.exec(text);
  const id = fromUrl?.[1] ?? text;
  return /^[\w-]{10,200}$/.test(id) ? id : null;
}

/**
 * Google checks the chooser's key against the address it is opened from, which it reads from the Referer of the
 * chooser's frame: with no Referer, a key restricted to app.selestial.io is refused and the chooser says "The API
 * developer key is invalid". Sign-in pages are served with Referrer-Policy: no-referrer
 * (src/lib/auth/private-links.ts), and a page keeps the policy it was loaded with. Signing in reaches the app without
 * a fresh page load, so until the next full reload every page sends no Referer at all. Before the chooser opens, the
 * page gets the app's own policy back (next.config.ts: strict-origin-when-cross-origin, which sends Google the origin
 * only, never the path). A meta element added later overrides the header for requests made after it.
 */
export function sendOriginToGoogle(doc: Pick<Document, "head" | "createElement" | "querySelector"> = document) {
  if (doc.querySelector('meta[name="referrer"][data-google-picker]')) return;
  const meta = doc.createElement("meta");
  meta.name = "referrer";
  meta.content = "strict-origin-when-cross-origin";
  meta.setAttribute("data-google-picker", "");
  doc.head.appendChild(meta);
}

function load(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new InputNotice("Google's file chooser could not be loaded. Check your connection and try again."));
    document.head.appendChild(script);
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The chooser's tabs. Folders are listed with a Docs view narrowed to the folder type, opened at My Drive so the
 * Owner can walk into sub-folders: Google's own FOLDERS view lists only a flat set and often shows nothing. Then the
 * shared drives and what was shared with them, where a company's folders usually live. `spreadsheets`: only Google
 * Sheets are listed (Settings › Connected apps › Google Sheets).
 */
export function pickerViews(picker: any, options: { folders: boolean; spreadsheets?: boolean; fileIds?: string[] }): any[] {
  const base = () => {
    const view = new picker.DocsView(options.spreadsheets ? picker.ViewId.SPREADSHEETS : picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(options.folders && !options.spreadsheets)
      .setMode(picker.DocsViewMode.LIST);
    if (options.folders && !options.spreadsheets) view.setMimeTypes(FOLDER_TYPE);
    return view;
  };
  // A pasted link: the chooser opens on that file, so picking it grants Selestial access to it.
  if (options.fileIds?.length) return [base().setFileIds(options.fileIds.join(","))];
  const mine = base().setParent("root").setLabel("My Drive");
  const drives = base().setEnableDrives(true).setLabel("Shared drives");
  const shared = base().setOwnedByMe(false).setLabel("Shared with me");
  const recent = options.folders || options.spreadsheets ? null : new picker.DocsView(picker.ViewId.RECENTLY_PICKED).setLabel("Recent");
  return [mine, drives, shared, ...(recent ? [recent] : [])];
}

const FOLDER_TYPE = "application/vnd.google-apps.folder";

/** `spreadsheets`: only Google Sheets are listed, and one is chosen at a time (Settings › Connected apps › Google Sheets). */
export async function pickFromDrive(options: { folders: boolean; spreadsheets?: boolean; loginHint?: string; fileIds?: string[] }): Promise<Picked[]> {
  const config = pickerConfig();
  if (!config) throw new InputNotice("Choosing files from Google Drive is still being set up by Selestial’s team.");
  sendOriginToGoogle();
  await Promise.all([load("https://accounts.google.com/gsi/client"), load("https://apis.google.com/js/api.js")]);
  const w = window as any;
  await new Promise<void>((resolve) => w.gapi.load("picker", { callback: resolve }));
  const token: string = await new Promise((resolve, reject) => {
    const client = w.google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: "https://www.googleapis.com/auth/drive.file",
      hint: options.loginHint,
      callback: (response: { access_token?: string; error?: string }) => (response.access_token ? resolve(response.access_token) : reject(new InputNotice("Google didn’t allow the file chooser. Try again, and allow access when Google asks."))),
      // The sign-in window was blocked or closed: without this the button would stay busy for good.
      error_callback: (error: { type?: string }) =>
        reject(new InputNotice(error.type === "popup_failed_to_open" ? "Your browser blocked Google’s sign-in window. Allow pop-ups for this site and try again." : "Google’s sign-in window was closed before the file chooser opened. Try again.")),
    });
    client.requestAccessToken({ prompt: "" });
  });
  return new Promise((resolve) => {
    const picker = w.google.picker;
    const views = pickerViews(picker, options);
    const builder = new picker.PickerBuilder()
      .setAppId(config.appId)
      .setDeveloperKey(config.apiKey)
      .setOAuthToken(token)
      .setOrigin(window.location.origin)
      // Shared drives (a team's company drive) are only listed with this on.
      .enableFeature(picker.Feature.SUPPORT_DRIVES);
    if (!options.spreadsheets) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
    for (const view of views) builder.addView(view);
    builder
      .setCallback((data: any) => {
        if (data.action === picker.Action.PICKED) resolve((data.docs ?? []).map((doc: any) => ({ id: doc.id, name: doc.name, mimeType: doc.mimeType })));
        else if (data.action === picker.Action.CANCEL) resolve([]);
      })
      .build()
      .setVisible(true);
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */
