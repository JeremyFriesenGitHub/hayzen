import { describe, expect, it } from "vitest";
import {
  parseDiscussionForums,
  parseDiscussionThreads,
  parseDiscussionTopics,
} from "./discussions.js";

const post = (id: number, over: object = {}) => ({
  PostId: id,
  ThreadId: 1,
  ParentPostId: id === 1 ? null : 1,
  PostingUserId: 777,
  PostingUserDisplayName: "Synthetic Classmate",
  Subject: id === 1 ? "Question 2" : "Re: Question 2",
  Message: { Text: "", Html: `<p>Body <b>${id}</b>, done</p>` },
  DatePosted: `2026-10-0${id}T12:00:00.000Z`,
  IsDeleted: false,
  IsRead: true,
  ...over,
});

describe("course discussions", () => {
  it("groups posts into threads: newest thread first, replies oldest first", () => {
    const threads = parseDiscussionThreads([
      post(3, { IsRead: false }),
      post(2),
      post(1),
      post(5, { ThreadId: 5, ParentPostId: null, Subject: "Midterm room" }),
    ]);
    expect(threads[0]!.body).toBe("Body 5, done");
    expect(threads.map((t) => [t.subject, t.replies.map((r) => r.id)])).toEqual([
      ["Midterm room", []],
      ["Question 2", ["2", "3"]],
    ]);
    expect(threads[1]!.replies.map((r) => r.unread)).toEqual([false, true]);
  });

  it("never passes on who wrote a post, or markup from one", () => {
    const html = `<p onclick="x()">Hi</p><script>alert(1)</script><img src=x onerror=alert(1)>`;
    const threads = parseDiscussionThreads([post(1, { Message: { Html: html } })]);
    const out = JSON.stringify(threads);
    expect(out).not.toMatch(/Synthetic Classmate|777/);
    expect(threads[0]!.body).toContain("Hi");
    expect(out).not.toMatch(/<|onclick|onerror/);
  });

  it("keeps replies when the first post was deleted, and drops deleted posts", () => {
    const threads = parseDiscussionThreads([post(1, { IsDeleted: true }), post(2), post(3)]);
    expect(threads).toMatchObject([{ id: "2", replies: [{ id: "3" }] }]);
    expect(parseDiscussionThreads([post(1, { IsDeleted: true })])).toEqual([]);
  });

  it("leaves out hidden forums and topics, and survives odd input", () => {
    expect(
      parseDiscussionForums([
        { ForumId: 1, Name: "Help" },
        { ForumId: 2, Name: "Staff only", IsHidden: true },
        { ForumId: "../3", Name: "Bad ID" },
      ]),
    ).toEqual([{ id: "1", name: "Help" }]);
    const topics = [
      { TopicId: 10, Name: "Assignment 1", Description: { Html: "<b>Ask here</b>" } },
      { TopicId: 11, Name: "Hidden", IsHidden: true },
    ];
    expect(parseDiscussionTopics(topics, { id: "1", name: "Help" })).toEqual([
      { id: "10", forumId: "1", forum: "Help", name: "Assignment 1", description: "Ask here" },
    ]);
    for (const odd of [null, {}, "x", [null, 3]]) expect(parseDiscussionThreads(odd)).toEqual([]);
  });
});
