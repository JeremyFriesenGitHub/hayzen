import type { DiscussionThread, DiscussionTopic } from "@hayzen/contracts";
import { htmlToPlainText } from "./clean.js";

const MAX_BODY = 8_000;
export const DISCUSSION_PAGE_SIZE = 200;

type Raw = Readonly<Record<string, unknown>>;

const rows = (raw: unknown): Raw[] =>
  Array.isArray(raw) ? raw.filter((r): r is Raw => r !== null && typeof r === "object") : [];

const idOf = (value: unknown): string | null =>
  (typeof value === "number" || typeof value === "string") && /^\d{1,20}$/.test(String(value))
    ? String(value)
    : null;

/** Discussion HTML is written by other people, so only its plain text ever leaves this file. */
function plainText(value: unknown): string {
  const rich = value as { Text?: unknown; Html?: unknown } | null | undefined;
  const text =
    typeof rich?.Html === "string" && rich.Html.trim()
      ? // Inline tags leave a gap before punctuation: "<b>absolutely</b>, or".
        htmlToPlainText(rich.Html).replace(/ +([.,!?;:])/g, "$1")
      : typeof rich?.Text === "string"
        ? rich.Text
        : "";
  return text.trim().slice(0, MAX_BODY);
}

const label = (value: unknown, fallback: string): string =>
  (typeof value === "string" ? value.trim().slice(0, 240) : "") || fallback;

export function parseDiscussionForums(
  raw: unknown,
): { readonly id: string; readonly name: string }[] {
  return rows(raw).flatMap((f) => {
    const id = idOf(f.ForumId);
    return id && f.IsHidden !== true ? [{ id, name: label(f.Name, "Discussions") }] : [];
  });
}

export function parseDiscussionTopics(
  raw: unknown,
  forum: { readonly id: string; readonly name: string },
): DiscussionTopic[] {
  return rows(raw).flatMap((t) => {
    const id = idOf(t.TopicId);
    if (!id || t.IsHidden === true) return [];
    const description = plainText(t.Description);
    return [
      {
        id,
        forumId: forum.id,
        forum: forum.name,
        name: label(t.Name, "Untitled topic"),
        ...(description ? { description } : {}),
      },
    ];
  });
}

/**
 * Posts of one topic as threads, newest thread first, with replies oldest first. The fields that say who wrote a post
 * are dropped here: Hayzen never shows, stores or sends classmates' names.
 */
export function parseDiscussionThreads(raw: unknown): DiscussionThread[] {
  const threads = new Map<
    string,
    Array<{ root: boolean; post: DiscussionThread["replies"][number]; subject: string }>
  >();
  for (const p of rows(raw)) {
    const id = idOf(p.PostId);
    const postedAt = typeof p.DatePosted === "string" ? Date.parse(p.DatePosted) : Number.NaN;
    if (!id || p.IsDeleted === true || Number.isNaN(postedAt)) continue;
    const threadId = idOf(p.ThreadId) ?? id;
    const entry = {
      root: idOf(p.ParentPostId) === null,
      subject: label(p.Subject, "Untitled post"),
      post: {
        id,
        body: plainText(p.Message),
        postedAt: new Date(postedAt).toISOString(),
        unread: p.IsRead === false,
      },
    };
    threads.set(threadId, [...(threads.get(threadId) ?? []), entry]);
  }
  return [...threads.values()]
    .map((entries) => {
      const ordered = entries.sort((a, b) => a.post.postedAt.localeCompare(b.post.postedAt));
      // The first post can be deleted or on an older page; the earliest one left then stands in for it.
      const first = ordered.find((e) => e.root) ?? ordered[0]!;
      return {
        ...first.post,
        subject: first.subject,
        replies: ordered.filter((e) => e !== first).map((e) => e.post),
      };
    })
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt));
}
