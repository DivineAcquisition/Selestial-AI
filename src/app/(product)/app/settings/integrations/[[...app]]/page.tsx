import { forward, type PageQuery } from "@/lib/app/forward";

/** Settings › Connected apps has an address that matches its name now (docs/glossary.md). The proxy sends old links on first. */
export default async function Page({ params, searchParams }: { params: Promise<{ app?: string[] }>; searchParams: PageQuery }) {
  const { app = [] } = await params;
  return forward(["/app/settings/connected-apps", ...app.map(encodeURIComponent)].join("/"), searchParams);
}
