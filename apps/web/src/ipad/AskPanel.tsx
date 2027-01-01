import type {
  ChatContextItem,
  ChatEvent,
  ChatMessage,
  ChatThread,
  ThreadId,
} from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { ArrowUp, ChevronLeft, Loader2, Pin, Sparkles, Square, SquarePen, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatMarkdown, type ChatMarkdownRenderers } from "~/components/chat/ChatMarkdown";
import { cx, relativeTime } from "~/lib/format";
import { recordAnswer } from "~/lib/starPrompt";
import { errorMessage, isUnavailable, type LiveRpcClient } from "~/rpc/client";
import { Mascot } from "~/components/Mascot";
import { useClock } from "./classMode";
import type { PhoneChats } from "./useChats";
import { useFollowEnd } from "./useFollowEnd";

export interface Turn {
  readonly id: number;
  readonly question: string;
  readonly selection: ChatContextItem | undefined;
  /** What a saved question was about: an attached page, a deadline, something circled. */
  readonly about?: string;
  answer: string;
  /** What the answer is saved under, known from its first word. */
  answerId?: string;
  message?: ChatMessage;
  working: string | null;
  error: string | null;
  done: boolean;
}

const CHAT_GONE = "This chat is no longer available. Ask again to start a new one.";
const OUT_OF_REACH = "Couldn’t reach your computer. Trying again…";
/** The desktop refuses a chat it forgot in a restart; an answer that fails is about something else. */
const isGone = (outcome: ChatEvent | HayzenRpcError) =>
  "code" in outcome &&
  (outcome.code === "NotFound" ||
    (outcome instanceof HayzenRpcError && outcome.code === "Unauthorized"));

/** The chat to continue next. One the desktop deleted, or forgot in a restart, can't be continued. */
export function nextThread(
  current: ThreadId | null,
  outcome: ChatEvent | HayzenRpcError,
): ThreadId | null {
  if (isGone(outcome)) return null;
  if (outcome instanceof HayzenRpcError || outcome.threadId.startsWith("thr_unsaved_"))
    return current;
  return outcome.threadId;
}

export function draftAfterAnswer(current: string, submitted: string, outcome: "done" | "error") {
  return outcome === "done" && current === submitted ? "" : current;
}

/** A saved conversation as the panel shows it: each question with the answer that followed it. */
export function turnsOf(messages: ReadonlyArray<ChatMessage>): Turn[] {
  const turns: Turn[] = [];
  for (const m of messages) {
    const last = turns.at(-1);
    if (m.role === "assistant" && last && !last.message) {
      last.answer = m.content;
      last.message = m;
    } else
      turns.push({
        id: turns.length,
        question: m.role === "user" ? m.content : "",
        selection: undefined,
        // Old chats were saved without these.
        about: (m.contextItems ?? [])
          .map((c) => (c.pageNumber ? `${c.label} · p.${c.pageNumber}` : c.label))
          .join(", "),
        answer: m.role === "user" ? "" : m.content,
        ...(m.role === "user" ? {} : { message: m }),
        working: null,
        error: null,
        done: true,
      });
  }
  return turns;
}

/**
 * A saved chat with this screen's failed questions put back. The computer keeps no reason for a
 * failure, and doesn't have a question that never reached it.
 */
export function withFailures(
  saved: ReadonlyArray<Turn>,
  shown: ReadonlyArray<Turn>,
  answering = false,
): Turn[] {
  // Both are in the same order, so each saved question is looked for after the one before it.
  let from = 0;
  let newer = false;
  const merged = saved.map((s, i) => {
    const at = shown.findIndex((t, j) => j >= from && t.question === s.question);
    newer = at < 0;
    if (newer) return s;
    from = at + 1;
    const open = !s.message && !(answering && i === saved.length - 1);
    return open && shown[at]?.error ? shown[at] : s;
  });
  // Once another screen has asked something newer, the chat has moved on from those at the end.
  return newer ? merged : [...merged, ...shown.slice(from).filter((t) => t.error)];
}

const QUICK = ["Explain this", "Summarize this", "Quiz me on this"] as const;

/**
 * Ask about what you circled, without leaving the page. Answers come from the same Ask Hayzen as the
 * desktop (it knows your courses), and the conversation lands there too.
 */
export function AskPanel({
  full = false,
  chats,
  transport,
  selection,
  onSelectionUsed,
  onOpenMaterial,
  onClose,
}: {
  /** Fill the screen, as the phone's Ask tab, instead of sliding over a page. */
  readonly full?: boolean;
  /** The computer's chats, on a phone. Without them the panel holds one conversation at a time. */
  readonly chats?: PhoneChats;
  readonly transport: LiveRpcClient;
  /** The newest lasso, waiting to be asked about. */
  readonly selection: ChatContextItem | null;
  readonly onSelectionUsed: () => void;
  readonly onOpenMaterial?: ((materialId: string, page: number) => void) | undefined;
  readonly onClose: () => void;
}) {
  const [turns, setTurns] = useState<ReadonlyArray<Turn>>([]);
  const [draft, setDraft] = useState("");
  const [threadId, setThreadId] = useState<ThreadId | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  /** When a tap last swapped Ask and Stop. The second tap of a double tap is not for the new button. */
  const swapped = useRef(-Infinity);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  /** Goes up on every question and every change of chat; anything started before then no longer applies. */
  const view = useRef(0);
  /** Another screen's question in this chat is being answered. */
  const [answering, setAnswering] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const online = transport.status.kind === "open";
  const running = turns.some((t) => !t.done);

  useEffect(() => () => stopRef.current?.(), []);

  const shared = chats?.threads;
  const { following, onScroll } = useFollowEnd(scroller, turns, !!shared);
  /** Leaves the chat on screen. An answer still on its way keeps going on the computer. */
  const leave = useCallback((next: ThreadId | null) => {
    view.current += 1;
    following.current = true;
    stopRef.current = null;
    setThreadId(next);
    setTurns([]);
    setAnswering(false);
    setLoading(!!next);
    setNotice(null);
  }, []);
  const show = useCallback(
    async (id: ThreadId) => {
      const at = view.current;
      try {
        const chat = await transport.call("chat.thread.get", { threadId: id });
        if (view.current !== at) return;
        const next = turnsOf(chat.messages);
        setNotice(null);
        setLoading(false);
        setAnswering(!!chat.answering);
        setTurns((old) => withFailures(next, old, chat.answering));
      } catch (err) {
        if (view.current !== at) return;
        setLoading(false);
        const gone = err instanceof HayzenRpcError && isGone(err);
        if (gone) leave(null);
        setNotice(gone ? CHAT_GONE : isUnavailable(err) ? OUT_OF_REACH : errorMessage(err));
      }
    },
    [transport, leave],
  );
  const openChat = (id: ThreadId) => {
    leave(id);
    void show(id);
  };
  const newChat = () => {
    // The question being answered may still be in the box; it belongs to the chat it was sent to.
    setDraft((current) => (running && current.trim() === turns.at(-1)?.question ? "" : current));
    leave(null);
  };

  // The open chat follows the computer: another screen wrote to it, or this phone reconnected.
  const follow = useRef<(changed?: ThreadId) => void>(() => undefined);
  follow.current = (changed) => {
    if (threadId && !running && (!changed || changed === threadId)) void show(threadId);
  };
  const live = !!shared && !!chats?.online;
  useEffect(() => {
    if (!live) return;
    follow.current();
    return transport.subscribe("chat.threads.subscribe", {}, (e) => follow.current(e.threadId));
  }, [live, transport]);

  // Sharing was switched off: take the computer's chats off the screen too.
  const wasShared = useRef(false);
  const refused = !!chats?.refused;
  useEffect(() => {
    if (wasShared.current && refused) leave(null);
    wasShared.current = !!shared;
  }, [shared, refused, leave]);

  const update = (id: number, patch: (t: Turn) => Partial<Turn>) =>
    setTurns((list) => list.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

  const ask = (question: string) => {
    const prompt = question.trim();
    const now = performance.now();
    if (!prompt || running || now - swapped.current < 400 || transport.status.kind !== "open")
      return;
    swapped.current = now;
    following.current = true;
    const id = Date.now();
    const item = selection ?? undefined;
    setTurns((list) => [
      ...list,
      {
        id,
        question: prompt,
        selection: item,
        answer: "",
        working: null,
        error: null,
        done: false,
      },
    ]);
    onSelectionUsed();
    const at = ++view.current;
    let chat = threadId;
    setNotice(null);
    setAnswering(false);
    stopRef.current = transport.stream(
      "chat.send",
      { prompt, ...(threadId ? { threadId } : {}), ...(item ? { contextItems: [item] } : {}) },
      {
        onEvent: (e) => {
          if (view.current !== at) return;
          if (e.type === "done" || e.type === "error")
            setDraft((current) => draftAfterAnswer(current, question, e.type));
          chat = nextThread(chat, e);
          setThreadId(chat);
          if (e.type === "text-delta")
            update(id, (t) => ({
              answer: t.answer + e.delta,
              answerId: e.messageId,
              working: null,
            }));
          else if (e.type === "tool-call")
            update(id, () => ({ working: "Checking your courses…" }));
          else if (e.type === "done") {
            recordAnswer();
            update(id, () => ({
              answer: e.message.content,
              message: e.message,
              working: null,
              done: true,
            }));
          } else if (e.type === "error")
            update(id, () => ({
              error: threadId && isGone(e) ? CHAT_GONE : e.message,
              working: null,
              done: true,
            }));
        },
        onError: (err) => {
          if (view.current !== at) return;
          setThreadId((current) => nextThread(current, err));
          update(id, () => ({
            error: threadId && isGone(err) ? CHAT_GONE : errorMessage(err),
            working: null,
            done: true,
          }));
        },
        onEnd: () => {
          if (view.current !== at) return;
          update(id, (t) => ({
            done: true,
            working: null,
            ...(t.answer || t.error ? {} : { error: "No answer came back." }),
          }));
          // Another screen may have asked here meanwhile.
          if (shared && chat) void show(chat);
        },
      },
    );
  };

  const stop = () => {
    const now = performance.now();
    if (now - swapped.current < 400) return;
    swapped.current = now;
    if (threadId && transport.status.kind === "open")
      void transport.call("chat.cancel", { threadId }).catch(() => undefined);
    stopRef.current?.();
    setTurns((list) => list.map((t) => (t.done ? t : { ...t, done: true, working: null })));
  };

  const hasChat = !!threadId || turns.length > 0;
  const inChat = !!shared && hasChat;
  const renderers: ChatMarkdownRenderers = {
    cite: () => null,
    material: (materialId, page) =>
      onOpenMaterial ? (
        <button
          type="button"
          onClick={() => onOpenMaterial(materialId, page)}
          className="mx-0.5 inline-flex cursor-pointer items-center rounded bg-primary/10 px-1.5 text-[0.75rem] font-medium text-primary"
        >
          p.{page}
        </button>
      ) : (
        <span className="mx-0.5 inline-flex items-center rounded bg-primary/10 px-1.5 text-[0.75rem] font-medium text-primary">
          p.{page}
        </span>
      ),
  };

  return (
    <aside
      className={cx(
        "absolute inset-y-0 right-0 z-40 flex flex-col bg-background",
        full ? "left-0" : "hz-safe-top w-[min(27rem,94vw)] border-l border-border shadow-2xl",
      )}
    >
      <div className="flex h-12 flex-none items-center gap-2 px-3">
        {inChat ? (
          <>
            <button
              type="button"
              onClick={newChat}
              aria-label="All chats"
              className="-ml-2 grid size-11 flex-none cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent"
            >
              <ChevronLeft className="size-5" />
            </button>
            <h2 className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold tracking-tight">
              {shared.find((t) => t.id === threadId)?.title ?? "New chat"}
            </h2>
            <button
              type="button"
              onClick={() => {
                newChat();
                composer.current?.focus();
              }}
              aria-label="New chat"
              className="-mr-2 grid size-11 flex-none cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent"
            >
              <SquarePen className="size-4.5" />
            </button>
          </>
        ) : (
          <>
            <Sparkles className="size-4 text-primary" />
            <h2 className="flex-1 text-[0.95rem] font-semibold tracking-tight">Ask Hayzen</h2>
          </>
        )}
        {!full && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent"
          >
            <X className="size-4.5" />
          </button>
        )}
      </div>

      <div
        // A box of its own for the list of chats, so that one always starts at its top.
        key={hasChat ? "chat" : "list"}
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-4"
      >
        {(loading || notice) && (
          <p role="status" className="pt-6 text-center text-sm text-muted-foreground">
            {loading ? "Opening this chat…" : notice}
          </p>
        )}
        {!inChat && chats && !!shared?.length && (
          <ChatList threads={shared} online={chats.online} onOpen={openChat} />
        )}
        {turns.length === 0 && !selection && !inChat && !shared?.length && (
          <p className="pt-6 text-center text-sm text-muted-foreground">
            {full
              ? "Ask about your deadlines, grades or anything in your course files."
              : "Pick the lasso and circle anything, a slide or your own notes, to ask about it."}
          </p>
        )}
        {refused && turns.length === 0 && (
          <p className="text-center text-xs text-muted-foreground">
            To see your computer’s chats here, turn on “Show your chats on your phone” in Hayzen on
            your computer, under Settings → iPad & Mobile.
          </p>
        )}
        {turns.map((t, i) => (
          // By position: a reload from the computer must not reset a half-answered exercise.
          <div key={i} className="space-y-2.5">
            {t.question && (
              <div
                className={cx(
                  "ml-8 rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 text-sm",
                  inChat && "whitespace-pre-wrap break-words",
                )}
              >
                {t.selection && <SelectionPreview item={t.selection} compact />}
                {t.about && <p className="mb-1 text-xs text-muted-foreground">{t.about}</p>}
                {t.question}
              </div>
            )}
            {t.answer && (
              <ChatMarkdown
                // An answer the computer replaced starts afresh, with its own code and exercises.
                key={t.message?.id ?? t.answerId}
                content={t.answer}
                renderers={{
                  ...renderers,
                  lesson: t.message?.study
                    ? {
                        message: t.message,
                        ask,
                        save: async (input) => {
                          const message = await transport.call("study.record", input);
                          update(t.id, () => ({ message }));
                        },
                      }
                    : undefined,
                }}
                streaming={!t.done}
              />
            )}
            {t.working && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> {t.working}
              </p>
            )}
            {!t.done && !t.answer && !t.working && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Mascot pose="thinking" className="-my-2 size-10" /> Thinking…
              </p>
            )}
            {/* This phone's question may have just cut off the answer above. The part that arrived shows when this turn ends. */}
            {inChat && t.done && !t.answer && !t.error && !(running && i === turns.length - 2) && (
              <p className="text-xs text-muted-foreground">
                {answering && i === turns.length - 1
                  ? "Answering…"
                  : "This question didn’t get an answer."}
              </p>
            )}
            {inChat && t.message?.stopped && (
              <p className="text-xs text-muted-foreground">Stopped early</p>
            )}
            {t.error && (
              <p className="rounded-lg bg-error-surface px-3 py-2 text-xs text-destructive-foreground">
                {t.error}
              </p>
            )}
          </div>
        ))}
        {turns.length > 0 && (
          <p className="text-center text-[0.7rem] text-muted-foreground/80">
            This conversation is also in Ask Hayzen on your computer.
          </p>
        )}
      </div>

      <div className={cx("flex-none border-t border-border/70 p-3", !full && "hz-safe-bottom")}>
        {selection && (
          <div className="mb-2">
            <SelectionPreview item={selection} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={running || !online}
                  onClick={() => ask(q)}
                  className="h-8 cursor-pointer rounded-full bg-primary/10 px-3 text-xs font-medium text-primary disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {!online && (
          <p role="status" className="mb-2 text-xs text-muted-foreground">
            Connect to your computer to ask. Your draft will stay here.
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            ref={composer}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={1}
            placeholder={
              selection
                ? "Ask about what you circled…"
                : turns.length === 0 && !inChat
                  ? shared?.length
                    ? "Start a new chat…"
                    : "Ask Hayzen…"
                  : "Ask a follow-up…"
            }
            className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2.5 text-base outline-none focus:border-ring"
          />
          {running ? (
            <button
              type="button"
              onClick={(e) => {
                // This button becomes Ask before the tap is over, and would send the draft again.
                e.preventDefault();
                stop();
              }}
              aria-label="Stop"
              className="grid size-11 flex-none cursor-pointer place-items-center rounded-xl bg-muted text-foreground"
            >
              <Square className="size-4" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Ask"
              disabled={!online || !draft.trim() || loading}
              className="grid size-11 flex-none cursor-pointer place-items-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
            >
              <ArrowUp className="size-5" />
            </button>
          )}
        </form>
      </div>
    </aside>
  );
}

function ChatList({
  threads,
  online,
  onOpen,
}: {
  readonly threads: ReadonlyArray<ChatThread>;
  readonly online: boolean;
  readonly onOpen: (id: ThreadId) => void;
}) {
  const now = useClock();
  return (
    <ul aria-label="Your chats" className="divide-y divide-border/70">
      {threads.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            disabled={!online}
            onClick={() => onOpen(t.id)}
            className="flex min-h-14 w-full cursor-pointer items-center gap-2 py-2.5 text-left disabled:cursor-default disabled:opacity-60"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{t.title}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {relativeTime(t.updatedAt, now)}
              </span>
            </span>
            {t.pinnedAt && (
              <Pin aria-label="Pinned" className="size-3.5 flex-none text-muted-foreground" />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

function SelectionPreview({
  item,
  compact = false,
}: {
  readonly item: ChatContextItem;
  readonly compact?: boolean;
}) {
  return (
    <div className={cx("flex gap-2.5", compact ? "mb-2" : "rounded-xl bg-muted/60 p-2")}>
      {item.image && (
        <img
          src={item.image}
          alt="What you circled"
          className={cx(
            "flex-none rounded-md bg-white object-contain ring-1 ring-black/10",
            compact ? "max-h-24 max-w-40" : "max-h-28 max-w-44",
          )}
        />
      )}
      {!compact && (
        <div className="min-w-0 text-xs">
          <p className="truncate font-medium">
            {item.label}
            {item.pageNumber ? ` · p.${item.pageNumber}` : ""}
          </p>
          {item.excerpt && (
            <p className="mt-0.5 line-clamp-3 text-muted-foreground">{item.excerpt}</p>
          )}
        </div>
      )}
    </div>
  );
}
