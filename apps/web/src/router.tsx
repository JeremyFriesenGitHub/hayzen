import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { AppShell } from "./AppShell";

export interface AssistantSearch {
  readonly thread?: string;
  readonly q?: string;
  readonly send?: boolean;
}

function assistantSearch(s: Record<string, unknown>): AssistantSearch {
  return {
    ...(typeof s.thread === "string" ? { thread: s.thread } : {}),
    ...(typeof s.q === "string" ? { q: s.q } : {}),
    ...(s.send === true || s.send === "true" || s.send === 1 ? { send: true } : {}),
  };
}

const rootRoute = createRootRoute({ component: AppShell });

// The AI workspace is home.
const assistantRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: assistantSearch,
  component: lazyRouteComponent(() => import("./routes/assistant")),
});

// Old deep links (`#/ask?thread=…`) keep working.
const askRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/ask",
  validateSearch: assistantSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/", search });
  },
});

const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/today",
  component: lazyRouteComponent(() => import("./routes/today")),
});

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar",
  validateSearch: (s: Record<string, unknown>): { view?: "week" | "agenda" } =>
    s.view === "week" || s.view === "agenda" ? { view: s.view } : {},
  component: lazyRouteComponent(() => import("./routes/calendar")),
});

const coursesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/courses",
  component: lazyRouteComponent(() => import("./routes/courses")),
});

const courseDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/courses/$courseId",
  component: lazyRouteComponent(() => import("./routes/course-detail")),
});

const degreeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/degree",
  component: lazyRouteComponent(() => import("./routes/degree")),
});

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: (s: Record<string, unknown>): { change?: string } =>
    typeof s.change === "string" ? { change: s.change } : {},
  component: lazyRouteComponent(() => import("./routes/inbox")),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: lazyRouteComponent(() => import("./routes/settings")),
});

// First-run setup. AppShell renders it without the workspace chrome.
const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/welcome",
  component: lazyRouteComponent(() => import("./routes/welcome")),
});

const routeTree = rootRoute.addChildren([
  assistantRoute,
  askRedirectRoute,
  todayRoute,
  calendarRoute,
  coursesRoute,
  courseDetailRoute,
  degreeRoute,
  inboxRoute,
  settingsRoute,
  welcomeRoute,
]);

// Hash history: works identically under `app://hayzen`, `vite dev` and a file preview.
export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  defaultPreload: "intent",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
