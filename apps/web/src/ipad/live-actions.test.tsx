import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { NotebookPageControls } from "~/components/NotebookPageControls";
import { AskPanel, draftAfterAnswer } from "./AskPanel";
import { canOpenClass } from "./classMode";
import type { PhoneChats } from "./useChats";

it("disables notebook edits and export without a connection", () => {
  const material = {
    id: "nb",
    notebook: {
      pages: [
        { id: "a", paper: "grid" },
        { id: "b", paper: "lined" },
      ],
    },
  };
  const html = renderToStaticMarkup(
    <NotebookPageControls
      material={material as never}
      page={1}
      transport={{ mode: "live", status: { kind: "closed" } } as never}
      onLayout={() => {}}
    />,
  );
  const buttons = html.match(/<button[^>]*>/g)!;
  expect(buttons.length).toBeGreaterThanOrEqual(5);
  expect(buttons.every((button) => button.includes(" disabled="))).toBe(true);
});
it("prevents offline and repeated class opens", () => {
  expect(canOpenClass({ kind: "closed" }, false)).toBe(false);
  const open = { kind: "open", serverVersion: "test" } as const;
  expect(canOpenClass(open, true)).toBe(false);
  expect(canOpenClass(open, false)).toBe(true);
});
it("explains why Ask is offline and only clears the submitted draft on success", () => {
  const html = renderToStaticMarkup(
    <AskPanel
      transport={{ status: { kind: "closed" } } as never}
      selection={null}
      onSelectionUsed={() => {}}
      onClose={() => {}}
    />,
  );
  expect(html).toContain("Connect to your computer to ask");
  expect(draftAfterAnswer("first", "first", "error")).toBe("first");
  expect(draftAfterAnswer("next", "first", "done")).toBe("next");
  expect(draftAfterAnswer("first", "first", "done")).toBe("");
});

it("lists the computer's chats on a phone, and says how to switch them on", () => {
  const ask = (chats?: PhoneChats) =>
    renderToStaticMarkup(
      <AskPanel
        full
        {...(chats ? { chats } : {})}
        transport={{ status: { kind: "closed" } } as never}
        selection={null}
        onSelectionUsed={() => {}}
        onClose={() => {}}
      />,
    );
  const updatedAt = "2026-10-02T12:00:00.000Z";
  const threads = [
    { id: "a", title: "Chat a", updatedAt, pinnedAt: updatedAt },
    { id: "b", title: "Chat b", updatedAt },
  ] as never;
  const open = ask({ threads, refused: false, online: true });
  expect(open.indexOf("Chat a")).toBeLessThan(open.indexOf("Chat b"));
  expect(open.match(/aria-label="Pinned"/g)).toHaveLength(1);
  const rows = (html: string) => html.match(/<li><button[^>]*>/g)!;
  expect(rows(open).some((row) => row.includes(" disabled="))).toBe(false);
  const closed = rows(ask({ threads, refused: false, online: false }));
  expect(closed.every((row) => row.includes(" disabled="))).toBe(true);
  const hint = "turn on “Show your chats on your phone”";
  expect(open).not.toContain(hint);
  expect(ask()).not.toContain(hint);
  expect(ask({ refused: true, online: true })).toContain(hint);
});
