import { describe, expect, it } from "vitest";
import {
  clockOptionsWith,
  DEFAULT_NOTIFICATION_PREFS,
  HOUR_CLOCK_OPTIONS,
  parseNotificationRoute,
  toggleDeadlineLead,
} from "./notifications";

describe("parseNotificationRoute", () => {
  it("accepts top-level notification destinations", () => {
    expect(parseNotificationRoute("/today")).toEqual({ to: "/today" });
    expect(parseNotificationRoute("/calendar")).toEqual({ to: "/calendar" });
    expect(parseNotificationRoute("/inbox")).toEqual({ to: "/inbox" });
    expect(parseNotificationRoute("/settings")).toEqual({ to: "/settings" });
    expect(parseNotificationRoute("/courses")).toEqual({ to: "/courses" });
  });

  it("decodes course detail routes safely", () => {
    expect(parseNotificationRoute("/courses/crs_1405")).toEqual({
      to: "/courses/$courseId",
      params: { courseId: "crs_1405" },
    });
    expect(parseNotificationRoute("/courses/comp%203005")).toEqual({
      to: "/courses/$courseId",
      params: { courseId: "comp 3005" },
    });
  });

  it("rejects arbitrary, malformed, or path-traversing routes", () => {
    expect(parseNotificationRoute("")).toBeNull();
    expect(parseNotificationRoute("/")).toBeNull();
    expect(parseNotificationRoute("https://evil.example/today")).toBeNull();
    expect(parseNotificationRoute("/today?foo=bar")).toBeNull();
    expect(parseNotificationRoute("/courses/a/b")).toBeNull();
    expect(parseNotificationRoute("/courses/a%2Fb")).toBeNull();
    expect(parseNotificationRoute("/courses/%E0%A4%A")).toBeNull();
    expect(parseNotificationRoute("/welcome")).toBeNull();
  });
});

describe("toggleDeadlineLead", () => {
  it("adds leads up to 3 sorted descending and prevents exceeding the cap", () => {
    const withThree = toggleDeadlineLead([1440, 120], 30);
    expect(withThree).toEqual([1440, 120, 30]);
    expect(toggleDeadlineLead(withThree, 10080)).toEqual([1440, 120, 30]);
  });

  it("removes a selected lead unless it is the last remaining one", () => {
    expect(toggleDeadlineLead([1440, 120], 1440)).toEqual([120]);
    expect(toggleDeadlineLead([120], 120)).toEqual([120]);
  });
});

describe("clockOptionsWith & defaults", () => {
  it("keeps custom clock values selectable in sorted order", () => {
    const withCustom = clockOptionsWith(["07:00", "08:00"], "07:30");
    expect(withCustom).toEqual(["07:00", "07:30", "08:00"]);
    expect(clockOptionsWith(HOUR_CLOCK_OPTIONS, "22:00")).toHaveLength(24);
  });

  it("defaults to lock-screen safe notifications", () => {
    expect(DEFAULT_NOTIFICATION_PREFS.showGrades).toBe(false);
    expect(DEFAULT_NOTIFICATION_PREFS.quietHours).toBe(true);
    expect(DEFAULT_NOTIFICATION_PREFS.deadlineLeads).toEqual([1440, 120]);
  });
});
