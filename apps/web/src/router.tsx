import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { AppShell } from "./AppShell";

const rootRoute = createRootRoute({ component: AppShell });

const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: lazyRouteComponent(() => import("./routes/today")),
});

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar",
  validateSearch: (s: Record<string, unknown>): { view?: "agenda" | "week" } =>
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

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: (s: Record<string, unknown>): { change?: string } =>
    typeof s.change === "string" ? { change: s.change } : {},
  component: lazyRouteComponent(() => import("./routes/inbox")),
});

const askRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/ask",
  validateSearch: (s: Record<string, unknown>): { thread?: string; q?: string } => ({
    ...(typeof s.thread === "string" ? { thread: s.thread } : {}),
    ...(typeof s.q === "string" ? { q: s.q } : {}),
  }),
  component: lazyRouteComponent(() => import("./routes/ask")),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: lazyRouteComponent(() => import("./routes/settings")),
});

const routeTree = rootRoute.addChildren([
  todayRoute,
  calendarRoute,
  coursesRoute,
  courseDetailRoute,
  inboxRoute,
  askRoute,
  settingsRoute,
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
