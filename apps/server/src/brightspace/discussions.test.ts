import type { CourseId, SemesterView } from "@hayzen/contracts";
import { describe, expect, it } from "vitest";
import type { BrightspaceBridge } from "../interfaces.js";
import { HAYZEN_TOOLS } from "../tools/registry.js";
import { readDiscussionThreads, readDiscussionTopics } from "./discussions.js";

const courseId = "course_bs_900" as CourseId;
const storeWith = (origin: "real" | "demo", over: object = {}) => ({
  getSemester: async () =>
    ({
      origin,
      courses: [{ id: courseId, universityId: "carleton", brightspaceOrgId: "900", ...over }],
    }) as unknown as SemesterView,
});
type Reply = Partial<Awaited<ReturnType<BrightspaceBridge["fetchJson"]>>>;
const bridgeWith = (reply: (path: string) => Reply) => {
  const paths: string[] = [];
  const bridge = {
    fetchJson: async (_uni: string, path: string) => {
      paths.push(path);
      return { status: 200, isJson: true, redirectedToSso: false, data: [], ...reply(path) };
    },
  } as unknown as BrightspaceBridge;
  return { bridge, paths };
};

describe("reading course discussions", () => {
  it("lists topics across forums, and a forum without topics is not an error", async () => {
    const { bridge, paths } = bridgeWith((path) =>
      path.endsWith("/forums/")
        ? {
            data: [
              { ForumId: 1, Name: "Help" },
              { ForumId: 2, Name: "Empty" },
            ],
          }
        : path.endsWith("/forums/1/topics/")
          ? { data: [{ TopicId: 10, Name: "Assignment 1" }] }
          : { status: 404, data: null },
    );
    expect(await readDiscussionTopics(storeWith("real"), bridge, courseId)).toEqual([
      { id: "10", forumId: "1", forum: "Help", name: "Assignment 1" },
    ]);
    expect(paths[0]).toBe("/d2l/api/le/1.75/900/discussions/forums/");
  });

  it("says when a long topic is cut off", async () => {
    const posts = Array.from({ length: 200 }, (_, i) => ({
      PostId: i + 1,
      ThreadId: i + 1,
      ParentPostId: null,
      Subject: "Post",
      DatePosted: "2026-10-01T12:00:00.000Z",
    }));
    const { bridge, paths } = bridgeWith(() => ({ data: posts }));
    const input = { courseId, forumId: "1", topicId: "10" };
    const page = await readDiscussionThreads(storeWith("real"), bridge, input);
    expect(page).toMatchObject({ truncated: true, threads: { length: 200 } });
    expect(paths[0]).toContain("/forums/1/topics/10/posts/?pageSize=200");
  });

  it.each([
    ["an ended session", { redirectedToSso: true }, "Unauthorized", /Sign in again/],
    ["a server error", { status: 500 }, "Unavailable", /HTTP 500/],
    ["a dropped connection", { status: 0 }, "Unavailable", /^Could not reach Brightspace/],
  ])("explains %s", async (_what, reply, code, message) => {
    const { bridge } = bridgeWith(() => reply);
    await expect(readDiscussionTopics(storeWith("real"), bridge, courseId)).rejects.toMatchObject({
      code,
      message: expect.stringMatching(message),
    });
  });

  it("sends nothing for sample data, another LMS or an unknown course", async () => {
    const { bridge, paths } = bridgeWith(() => ({}));
    const refused = [
      readDiscussionTopics(storeWith("demo"), bridge, courseId),
      readDiscussionTopics(storeWith("real", { universityId: "uiuc" }), bridge, courseId),
      readDiscussionTopics(storeWith("real"), bridge, "course_bs_1" as CourseId),
    ];
    for (const call of refused) await expect(call).rejects.toHaveProperty("code");
    expect(paths).toEqual([]);
  });

  it("gives no AI tool access to what classmates wrote", () => {
    expect(HAYZEN_TOOLS.filter((t) => /discussion/i.test(t.name))).toEqual([]);
  });
});
