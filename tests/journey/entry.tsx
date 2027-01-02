/**
 * The product as an Owner opens it, for tests/journey: the real gate, frame, layouts and pages under src/app, matched to
 * the address as Next.js would, with sign-in, routing and Convex's socket stood in for (./mocks). A page that fails says
 * so in window.__crash instead of leaving a blank screen that a check could miss.
 */
import { Component, lazy, Suspense, use, useMemo } from "react";
import { createRoot } from "react-dom/client";

import { ErrorMonitor } from "@/components/app/error-monitor";
import WorkspaceError from "@/app/(product)/app/error";
import { AppGate } from "@/components/app/gate";
import { MotionPreferences } from "@/components/motion/preferences";

import { usePathname, useSearchParams, Redirect } from "./mocks/next-navigation";
import { townMap } from "./mocks/town-map";

type Module = { default: React.ComponentType<{ children?: React.ReactNode; params?: Promise<Params>; searchParams?: Promise<Record<string, string>> }> };
const ROOT = "../../src/app/(product)/app";
const pages = import.meta.glob<Module>("../../src/app/(product)/app/**/page.tsx");
const layouts = import.meta.glob<Module>(["../../src/app/(product)/app/**/layout.tsx", "!../../src/app/(product)/app/layout.tsx"]);

const segmentsOf = (file: string, leaf: string) => file.slice(ROOT.length + 1, -leaf.length).split("/").filter((part) => part && !/^\(.*\)$/.test(part));
type Params = Record<string, string | string[]>;
function match(pattern: string[], path: string[]): Params | null {
  const params: Params = {};
  for (const [index, part] of pattern.entries()) {
    // As Next.js gives it: the parts as a list, and nothing at all when an optional one has none.
    if (/^\[\[?\.\.\./.test(part)) return path.length > index ? { ...params, [part.replace(/[[\].]/g, "")]: path.slice(index).map(decodeURIComponent) } : part.startsWith("[[") ? params : null;
    if (path[index] === undefined) return null;
    if (/^\[/.test(part)) params[part.slice(1, -1)] = decodeURIComponent(path[index]);
    else if (part !== path[index]) return null;
  }
  return pattern.length === path.length ? params : null;
}
const routes = Object.entries(pages).map(([file, load]) => ({ pattern: segmentsOf(file, "page.tsx"), load }));
// A named page wins over one that takes any name, as in Next.js.
routes.sort((a, b) => a.pattern.filter((part) => part.startsWith("[")).length - b.pattern.filter((part) => part.startsWith("[")).length);
const frames = Object.entries(layouts).map(([file, load]) => ({ pattern: segmentsOf(file, "layout.tsx"), load })).sort((a, b) => a.pattern.length - b.pattern.length);

const loaded = new Map<string, Promise<unknown>>();
const once = <T,>(key: string, make: () => Promise<T>): Promise<T> => {
  if (!loaded.has(key)) loaded.set(key, make());
  return loaded.get(key) as Promise<T>;
};

/** Staff pages a journey opens, without the console's frame around them. The server still refuses anyone who isn't staff. */
const staffPages = import.meta.glob<Module>(["../../src/app/(product)/staff/creative-economics/page.tsx", "../../src/app/(product)/staff/platform-economics/page.tsx"]);
function StaffPage({ load }: { load: () => Promise<Module> }) {
  const Screen = use(once(`staff:${load.toString()}`, load)).default;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-8">
      <Screen />
    </main>
  );
}

function Page() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const path = useMemo(() => pathname.replace(/^\/app\/?/, "").split("/").filter(Boolean), [pathname]);
  const found = routes.map((route) => ({ route, params: match(route.pattern, path) })).find((row) => row.params);
  if (!found) return <main data-missing>No page at {pathname}</main>;
  const { route, params } = found;
  const key = route.pattern.join("/");
  const loadedPage = use(once(`page:${key}`, route.load));
  const wraps = frames.filter((frame) => frame.pattern.every((part, index) => part === path[index])).map((frame) => use(once(`layout:${frame.pattern.join("/")}`, frame.load)).default);
  const props = { params: once(`params:${pathname}`, async () => params!), searchParams: once(`search:${search}`, async () => Object.fromEntries(new URLSearchParams(search))) };
  const Screen = loadedPage.default;
  // A page that is an async function runs on the server in Next.js; here it is awaited before it is drawn.
  const body = Screen.constructor.name === "AsyncFunction" ? use(once(`async:${pathname}?${search}`, async () => (Screen as unknown as (props: object) => Promise<React.ReactNode>)(props))) : <Screen {...props} />;
  return wraps.reduceRight<React.ReactNode>((inner, Layout) => <Layout>{inner}</Layout>, body);
}

class Catch extends Component<{ children: React.ReactNode; at: string; page?: boolean }, { error: Error | null; at: string }> {
  state = { error: null as Error | null, at: this.props.at };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  static getDerivedStateFromProps(props: { at: string }, state: { at: string }) {
    return props.at === state.at ? null : { error: null, at: props.at };
  }
  componentDidCatch(error: Error) {
    if (error instanceof Redirect) return window.history.replaceState(null, "", error.href);
    ((window as unknown as { __crash?: string[] }).__crash ??= []).push(`${this.props.at}: ${error.stack ?? error.message}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    // Inside the frame, what a person is shown is the app's own error page.
    if (this.props.page) return <div data-crash><WorkspaceError error={this.state.error} retry={() => this.setState({ error: null })} /></div>;
    return <main data-crash>{this.state.error.message}</main>;
  }
}

/** The pages a visitor opens from a link: no sign-in and no app around them, as in src/app/b, src/app/apply and src/app/c. */
const LiveBooking = lazy(async () => ({ default: (await import("@/components/booking/live")).LiveBooking }));
const RoleApplyPage = lazy(async () => ({ default: (await import("@/components/applicant/public-apply")).RoleApplyPage }));
const ApplyPage = lazy(async () => ({ default: (await import("@/components/applicant/apply-page")).ApplyPage }));
const PortalPage = lazy(async () => ({ default: (await import("@/components/cleaner/portal-page")).PortalPage }));
const ClarifyPage = lazy(async () => ({ default: (await import("@/components/applicant/clarify-page")).ClarifyPage }));
const HiringOfferPage = lazy(async () => ({ default: (await import("@/components/applicant/hiring-offer-page")).HiringOfferPage }));
const JobPage = lazy(async () => ({ default: (await import("@/components/cleaner/job-page")).JobPage }));
const FocusPage = lazy(async () => ({ default: (await import("@/components/cleaner/job-page")).FocusPage }));
const CarePage = lazy(async () => ({ default: (await import("@/components/public/care-page")).CarePage }));
const PlanPage = lazy(async () => ({ default: (await import("@/components/public/plan-page")).PlanPage }));
const MyWorkVisit = lazy(async () => ({ default: (await import("@/components/cleaner/my-work")).MyWorkVisit }));
const MyWorkHome = lazy(async () => ({ default: (await import("@/components/cleaner/my-work")).MyWorkHome }));
/** A free resource with its real page body; the site's own header and footer read a server this journey has none of. */
const ResourceBody = lazy(async () => {
  const [{ ResourcePageView }, { resourceBy }] = await Promise.all([import("@/components/resources/resource-page"), import("@/lib/resources/content")]);
  return { default: ({ slug }: { slug: string }) => <ResourcePageView resource={resourceBy(slug)!} /> };
});
function outside(pathname: string): React.ReactNode {
  const [kind, first, second, third] = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (kind === "b" && second) return <LiveBooking handle={first} slug={second} />;
  if (kind === "apply" && second) return <RoleApplyPage handle={first} slug={second} />;
  if (kind === "c" && first === "apply" && second) return <ApplyPage token={second} />;
  if (kind === "c" && first === "clarify" && second) return <ClarifyPage token={second} />;
  if (kind === "c" && first === "portal" && second) return <PortalPage token={second} />;
  if (kind === "c" && first === "hiring-offer" && second) return <HiringOfferPage token={second} />;
  if (kind === "c" && first === "job" && second) return <JobPage token={second} view={third === "photos" || third === "delay" ? third : "job"} />;
  if (kind === "c" && (first === "checklist" || first === "photos") && second) return <FocusPage token={second} />;
  if (kind === "c" && first === "care" && second) return <CarePage token={second} />;
  if (kind === "c" && first === "plan" && second) return <PlanPage token={second} />;
  if (kind === "work" && first && second === "visit" && third) return <MyWorkVisit companyId={first as never} assignmentId={third as never} view="job" />;
  if (kind === "work" && first) return <MyWorkHome companyId={first as never} />;
  if (kind === "resources" && first) return <ResourceBody slug={first} />;
  return null;
}

function App() {
  const pathname = usePathname();
  const visitor = outside(pathname);
  if (visitor)
    return (
      <Catch at={pathname}>
        <Suspense fallback={<p>Loading…</p>}>{visitor}</Suspense>
      </Catch>
    );
  const staff = Object.entries(staffPages).find(([file]) => file.endsWith(`${pathname}/page.tsx`));
  if (staff)
    return (
      <Catch at={pathname}>
        <Suspense fallback={<p>Loading…</p>}>
          <StaffPage load={staff[1]} />
        </Suspense>
      </Catch>
    );
  return (
    <MotionPreferences>
      <ErrorMonitor />
      <Catch at={pathname}>
        <AppGate>
          <Catch at={pathname} page>
            <Suspense fallback={<p>Loading…</p>}>
              <Page />
            </Suspense>
          </Catch>
        </AppGate>
      </Catch>
    </MotionPreferences>
  );
}

townMap();
// A page that sends people on does it by throwing, as in Next.js, which doesn't report that as a fault. Everything else caught is one.
createRoot(document.getElementById("root")!, { onCaughtError: (error, info) => void (error instanceof Redirect || console.error(error, info.componentStack)) }).render(<App />);
