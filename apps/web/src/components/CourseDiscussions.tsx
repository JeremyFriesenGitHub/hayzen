import type { Course, DiscussionThread, DiscussionTopic } from "@hayzen/contracts";
import { getUniversity, lmsName } from "@hayzen/core";
import { ChevronRight, ExternalLink, MessagesSquare } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";

import { Collapsible, CollapsiblePanel } from "~/components/ui/collapsible";
import { Spinner } from "~/components/ui/spinner";
import { openExternal } from "~/lib/external";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow } from "~/state/store";

type Loaded<T> =
  | { readonly state: "idle" | "loading" }
  | { readonly state: "ready"; readonly value: T }
  | { readonly state: "error"; readonly message: string };

/** Loads on the first open, and again after an error or on Retry. Closing keeps what was read. */
function useOnOpen<T>(load: () => Promise<T>) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Loaded<T>>({ state: "idle" });
  const run = useCallback(() => {
    setData({ state: "loading" });
    load().then(
      (value) => setData({ state: "ready", value }),
      (e) => setData({ state: "error", message: errorMessage(e) }),
    );
  }, [load]);
  const toggle = () => {
    if (!open && data.state !== "ready" && data.state !== "loading") run();
    setOpen(!open);
  };
  return { open, toggle, data, retry: run };
}

function Disclosure(props: {
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <Collapsible open={props.open}>
      <button
        type="button"
        aria-expanded={props.open}
        onClick={props.onToggle}
        className={cx(
          "flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-[0.8rem] outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.className,
        )}
      >
        <ChevronRight
          aria-hidden
          className={cx(
            "size-3.5 flex-none text-fg-subtle transition-transform duration-150 motion-reduce:transition-none",
            props.open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 truncate">{props.title}</span>
        {props.aside && (
          <span className="nums flex-none text-[0.68rem] text-fg-subtle">{props.aside}</span>
        )}
      </button>
      <CollapsiblePanel>{props.children}</CollapsiblePanel>
    </Collapsible>
  );
}

function Status<T>(props: {
  readonly data: Loaded<T>;
  readonly loading: string;
  readonly onRetry: () => void;
  readonly children: (value: T) => ReactNode;
}) {
  const { data } = props;
  if (data.state === "ready") return props.children(data.value);
  if (data.state === "error")
    return (
      <p role="alert" className="px-3 py-2 text-xs text-bad">
        {data.message}{" "}
        <button type="button" className="cursor-pointer underline" onClick={props.onRetry}>
          Retry
        </button>
      </p>
    );
  return (
    <p role="status" className="flex items-center gap-2 px-3 py-2 text-xs text-fg-muted">
      <Spinner size="xs" /> {props.loading}
    </p>
  );
}

function PostBody({ body }: { readonly body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[0.78rem] leading-relaxed text-fg">
      {body || <span className="text-fg-subtle">No text. It may hold only an attachment.</span>}
    </p>
  );
}

function Thread({ thread }: { readonly thread: DiscussionThread }) {
  const now = useNow();
  const [open, setOpen] = useState(false);
  const unread = [thread, ...thread.replies].filter((p) => p.unread).length;
  const replies = thread.replies.length;
  return (
    <Disclosure
      open={open}
      onToggle={() => setOpen(!open)}
      className="pl-8"
      title={<span className={cx(unread > 0 && "font-semibold")}>{thread.subject}</span>}
      aside={[
        unread > 0 && `${unread} unread`,
        replies > 0 && `${replies} ${replies === 1 ? "reply" : "replies"}`,
        relativeTime(thread.postedAt, now),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <div className="space-y-3 pb-3 pl-[3.35rem] pr-3">
        <PostBody body={thread.body} />
        {thread.replies.map((reply) => (
          <div key={reply.id} className="border-l border-line pl-3">
            <p className="mb-0.5 text-[0.68rem] text-fg-subtle">
              Reply · {relativeTime(reply.postedAt, now)}
              {reply.unread && " · unread"}
            </p>
            <PostBody body={reply.body} />
          </div>
        ))}
      </div>
    </Disclosure>
  );
}

function Topic(props: { readonly course: Course; readonly topic: DiscussionTopic }) {
  const { course, topic } = props;
  const { transport } = useHayzen();
  const uni = getUniversity(course.universityId);
  const load = useCallback(
    () =>
      transport.call("discussions.threads", {
        courseId: course.id,
        forumId: topic.forumId,
        topicId: topic.id,
      }),
    [transport, course.id, topic.forumId, topic.id],
  );
  const { open, toggle, data, retry } = useOnOpen(load);
  const url = `${uni.brightspaceOrigin}/d2l/le/${course.brightspaceOrgId}/discussions/topics/${topic.id}/View`;
  return (
    <Disclosure
      open={open}
      onToggle={toggle}
      title={<span className="font-medium">{topic.name}</span>}
      aside={
        data.state === "ready" &&
        `${data.value.threads.length} ${data.value.threads.length === 1 ? "thread" : "threads"}`
      }
    >
      <div className="pb-2">
        {topic.description && (
          <p className="whitespace-pre-wrap break-words px-3 pb-2 pl-8 text-xs text-fg-muted">
            {topic.description}
          </p>
        )}
        <Status data={data} loading="Loading posts…" onRetry={retry}>
          {({ threads, truncated }) => (
            <>
              {threads.length === 0 && (
                <p className="px-3 py-1 pl-8 text-xs text-fg-muted">No posts yet.</p>
              )}
              {threads.map((t) => (
                <Thread key={t.id} thread={t} />
              ))}
              {truncated && (
                <p className="px-3 py-1 pl-8 text-xs text-fg-muted">
                  Only the newest posts are shown.
                </p>
              )}
            </>
          )}
        </Status>
        <button
          type="button"
          onClick={() => openExternal(url)}
          className="ml-8 mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-brand-ink hover:underline"
        >
          <ExternalLink size={11} /> Reply on {lmsName(uni)}
        </button>
      </div>
    </Disclosure>
  );
}

/** Course discussions, read live from Brightspace. Everything starts closed, and nothing loads until it is opened. */
export function CourseDiscussions({ course }: { readonly course: Course }) {
  const { transport } = useHayzen();
  const load = useCallback(
    () => transport.call("discussions.topics", { courseId: course.id }),
    [transport, course.id],
  );
  const { open, toggle, data, retry } = useOnOpen(load);
  const unread = course.lmsUpdates?.unreadDiscussions ?? 0;
  const lms = lmsName(getUniversity(course.universityId));
  return (
    <section className="card overflow-hidden">
      <Disclosure
        open={open}
        onToggle={toggle}
        title={
          <span className="flex items-center gap-1.5 font-semibold">
            <MessagesSquare size={13} className="text-fg-subtle" /> Discussions
          </span>
        }
        aside={unread > 0 && `${unread} unread`}
      >
        <div className="border-t border-line">
          <Status data={data} loading={`Loading from ${lms}…`} onRetry={retry}>
            {(topics) =>
              topics.length === 0 ? (
                <p className="px-3 py-2 text-xs text-fg-muted">
                  This course has no discussion topics.
                </p>
              ) : (
                topics.map((topic, i) => (
                  <div key={topic.id}>
                    {topic.forumId !== topics[i - 1]?.forumId && (
                      <p className="eyebrow px-3 pb-1 pt-3">{topic.forum}</p>
                    )}
                    <Topic course={course} topic={topic} />
                  </div>
                ))
              )
            }
          </Status>
          <p className="border-t border-line px-3 py-2 text-[0.68rem] text-fg-subtle">
            Read live from {lms}. Hayzen leaves out names, saves nothing, and never shares posts
            with Ask.
          </p>
        </div>
      </Disclosure>
    </section>
  );
}
