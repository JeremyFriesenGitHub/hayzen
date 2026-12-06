/** Ctrl/⌘ + digit jumps straight to a page, in sidebar order. */
export const NAV_SHORTCUTS: ReadonlyArray<{ readonly key: string; readonly to: string; readonly label: string }> = [
  { key: "1", to: "/", label: "Assistant" },
  { key: "2", to: "/today", label: "Today" },
  { key: "3", to: "/calendar", label: "Schedule & Exams" },
  { key: "4", to: "/courses", label: "Courses & Grades" },
  { key: "5", to: "/degree", label: "Degree & Transcript" },
  { key: "6", to: "/inbox", label: "Inbox" },
];
