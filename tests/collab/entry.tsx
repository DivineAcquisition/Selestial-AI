/**
 * The local sandbox's pages: the product's own screens at the product's own addresses, over ./live-convex.tsx. A strip at the
 * foot (never in the product) picks the journey, who is looking and what happens next in the story. `?as=manager` and
 * `window.__bare` are for ./run.mjs, which checks and photographs the same pages without the strip.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";

import { AgentConversations } from "@/components/app/agent-collab/conversations";
import { RunList } from "@/components/app/agent-runtime/runs";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { ChatFrame } from "@/components/app/chat/hub/frame";
import { AgentChat, GeneralChat, NewChat } from "@/components/app/chat/hub/screens";
import { CleanerProfileScreen } from "@/components/app/cleaners/profile-screen";
import { ClientsScreen } from "@/components/app/clients/directory";
import { CompanyProvider, type Role } from "@/components/app/company";
import { DetailProvider } from "@/components/app/detail-panel";
import { ObjectiveDetail } from "@/components/app/objectives/detail";
import { VisitInspector } from "@/components/app/screens/dispatch/live/inspector";
import { AgentSettings } from "@/components/app/settings/agents";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";

type About = { scene: string; companyId: string; companyName: string; timezone: string; start: { path: string; try: string[] }; events: string[]; ids: Record<string, string>; now: number };
type SandboxWindow = Window & { __as?: string; __bare?: boolean; __about?: About };
const w = window as SandboxWindow;
const post = async (path: string, body: object = {}) => (await fetch(`/__sandbox${path}`, { method: "POST", body: JSON.stringify(body) })).json();

/** One visit as Live Jobs opens it, without the day around it. */
function OpenVisit({ jobId, now }: { jobId: string; now: number }) {
  const [tab, setTab] = useState<ComponentProps<typeof VisitInspector>["tab"]>("visit");
  return <VisitInspector jobId={jobId as never} day={null} now={now} position={null} viewedDay="" onDay={() => undefined} tab={tab} onTab={setTab} onClose={() => undefined} asking={null} />;
}

const WHO = ["owner", "manager", "office"] as const;
const SCENE_NAMES: Record<string, string> = { recurring: "Sales and Dispatch: a regular clean", staffing: "Dispatch and Recruiter: a shortage", recovery: "Quality, Care and Retention: a recovery", objective: "Several agents: one objective" };
const EVENT_NAMES: Record<string, string> = { "devon-free": "Devon can work every Friday", "devon-away-thursdays": "Devon is away three Thursdays", "one-ready": "One cleaner becomes ready", "gap-filled": "Someone else fills the gap", "book-correction": "A person books the correction", "crew-done": "The crew does it, Quality reviews", "customer-confirms": "The customer confirms" };

function Page({ path, about }: { path: string; about: About }) {
  const [, , first, second, third] = path.split("/");
  const id = third ?? second ?? "";
  if (first === "chat") return <ChatFrame>{second === "agent" && third ? <AgentChat key={third} id={third} /> : second ? <GeneralChat key={second} id={second} /> : <NewChat />}</ChatFrame>;
  if (path === "/app/agents/conversations") return <AgentConversations />;
  if (path === "/app/agents/runs") return <RunList />;
  if (first === "clients") return <ClientsScreen />;
  if (first === "cleaners" && second) return <CleanerProfileScreen cleanerId={second} section={(third ?? "overview") as never} />;
  if (first === "objectives" && second) return <ObjectiveDetail objectiveId={id as never} />;
  if (path === "/app/settings/agents") return <AgentSettings />;
  if (path === "/app/live") return <OpenVisit jobId={about.ids.jobId!} now={about.now} />;
  return (
    <div className="grid max-w-prose gap-2">
      <h1 className="font-heading text-xl text-strong">{SCENE_NAMES[about.scene]}</h1>
      <ol className="grid list-decimal gap-1 pl-5 text-sm">
        {about.start.try.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <a className="text-sm font-medium text-brand-300 underline" href={about.start.path === "/app/chat/agent/new" ? "/app/chat?to=sales" : about.start.path}>
        Start
      </a>
    </div>
  );
}

function Strip({ about }: { about: About }) {
  return (
    <aside aria-label="Sandbox controls" className="fixed right-3 bottom-3 z-50 flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 text-xs shadow-lg">
      <strong>Sandbox</strong>
      <select
        aria-label="Journey"
        value={about.scene}
        onChange={(event) => {
          // A whole new page: another scene has its own clock and company.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- not a Next.js page
          void post("/scene", { scene: event.target.value }).then(() => window.location.assign("/"));
        }}
        className="rounded border border-border bg-card px-1 py-0.5"
      >
        {Object.entries(SCENE_NAMES).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="Signed in as"
        value={w.__as}
        onChange={(event) => {
          localStorage.setItem("sandbox-as", event.target.value);
          location.reload();
        }}
        className="rounded border border-border bg-card px-1 py-0.5"
      >
        {WHO.map((who) => (
          <option key={who}>{who}</option>
        ))}
      </select>
      {about.events.map((event) => (
        <button key={event} type="button" className="rounded border border-border px-1.5 py-0.5 hover:border-brand-500" onClick={() => void post("/event", { event })}>
          {EVENT_NAMES[event] ?? event}
        </button>
      ))}
      <Link href="/" className="underline">
        What to try
      </Link>
      <a href="/app/agents/conversations" className="underline">
        Agent conversations
      </a>
      <a href="/app/settings/agents" className="underline">
        Settings
      </a>
    </aside>
  );
}

function App({ about }: { about: About }) {
  const path = usePathname();
  // A link inside the app moves the page without loading it again, as Next.js does.
  useEffect(() => {
    const go = (event: MouseEvent) => {
      const link = (event.target as Element).closest("a");
      if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || link.origin !== location.origin || link.target || !link.pathname.startsWith("/app")) return;
      event.preventDefault();
      history.pushState(null, "", link.href);
      if (!link.hash) window.scrollTo({ top: 0 });
    };
    document.addEventListener("click", go);
    return () => document.removeEventListener("click", go);
  }, []);
  const role = (w.__as ?? "owner") as Role;
  return (
    <CompanyProvider company={{ companyId: about.companyId as never, name: about.companyName, timezone: about.timezone, role, userId: role }}>
      <ChatProvider companyId={about.companyId} userId={role}>
        <SidebarStateProvider userId={role} companyId={about.companyId}>
          <DetailProvider>
            <AppShell company={about.companyName} sidebar={(close) => <Sidebar company={about.companyName} companyId={about.companyId} businesses={[]} onSwitchBusiness={() => undefined} role={role} onNavigate={close} />}>
              <Page path={path} about={about} />
            </AppShell>
          </DetailProvider>
        </SidebarStateProvider>
      </ChatProvider>
      {w.__bare ? null : <Strip about={about} />}
    </CompanyProvider>
  );
}

function Root() {
  const [about, setAbout] = useState<About | null>(null);
  useEffect(() => {
    void post("/about").then((found: About) => {
      w.__about = found;
      setAbout(found);
    });
  }, []);
  return about ? <App about={about} /> : null;
}

w.__as = new URLSearchParams(location.search).get("as") ?? w.__as ?? localStorage.getItem("sandbox-as") ?? "owner";
createRoot(document.getElementById("root")!).render(<Root />);
