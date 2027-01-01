import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Turn } from "./AskPanel";

/** Within this many pixels of the end counts as "at the end". */
const END_SLACK_PX = 60;

/** Changes when a turn has something new to read. Progress in an exercise is left out on purpose. */
const news = ({ question, answer, message, working, error, done }: Turn) =>
  [question.length, answer.length, message?.id, message?.stopped, working, error, done].join();

/**
 * Keeps the newest text of a chat in view. With the computer's chats, scrolling away from the end
 * lets go and reaching it takes hold again, much as `useTimelineFollow` does on the computer. Set
 * `following` before a change that has to go to the end, such as a new question. Without the
 * computer's chats every change goes to the end.
 */
export function useFollowEnd(
  scroller: RefObject<HTMLElement | null>,
  turns: ReadonlyArray<Turn>,
  shared: boolean,
) {
  const following = useRef(true);
  /** Where the end was when the box last scrolled. */
  const end = useRef(0);
  // A shared chat also loads again after a reconnect or a rename. Then nothing new is at the end.
  const contentKey = shared ? turns.map(news).join() : turns;

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !turns.length) return;
    const follow = () => {
      if (following.current || !shared) box.scrollTo({ top: box.scrollHeight });
    };
    if (box.clientHeight || !shared) return follow();
    // Behind another tab nothing scrolls, so catch up when this one is back.
    const observer = new ResizeObserver(() => {
      if (!box.clientHeight) return;
      observer.disconnect();
      follow();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [scroller, contentKey, shared]);

  const onScroll = () => {
    const box = scroller.current;
    if (!box?.clientHeight) return;
    const was = end.current;
    end.current = box.scrollHeight - box.clientHeight;
    if (end.current - box.scrollTop <= END_SLACK_PX) following.current = true;
    // When the phone is turned or the text grows, the browser scrolls too. That isn't the reader.
    else if (end.current === was) following.current = false;
  };

  return { following, onScroll };
}
