import type { CourseId, DiscussionThread, DiscussionTopic, UniversityId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import {
  DISCUSSION_PAGE_SIZE,
  getUniversity,
  isBrightspaceLms,
  lmsName,
  mapWithConcurrency,
  parseDiscussionForums,
  parseDiscussionThreads,
  parseDiscussionTopics,
} from "@hayzen/core";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";

const LE = "/d2l/api/le/1.75";
const MAX_FORUMS = 40;
const READ_TIMEOUT_MS = 45_000;

/**
 * Course discussions, read from Brightspace when the student opens them. Other students wrote these posts, so nothing
 * here is saved, logged, or given to an AI tool, and paired devices cannot call it.
 */
export async function readDiscussionTopics(
  store: Pick<SemesterStore, "getSemester">,
  bridge: BrightspaceBridge | null,
  courseId: CourseId,
): Promise<DiscussionTopic[]> {
  const { base, read } = await openCourse(store, bridge, courseId);
  const forums = parseDiscussionForums(await read(`${base}/forums/`)).slice(0, MAX_FORUMS);
  const topics = await mapWithConcurrency(forums, 2, async (forum) =>
    parseDiscussionTopics(await read(`${base}/forums/${forum.id}/topics/`), forum),
  );
  return topics.flat();
}

export async function readDiscussionThreads(
  store: Pick<SemesterStore, "getSemester">,
  bridge: BrightspaceBridge | null,
  input: { readonly courseId: CourseId; readonly forumId: string; readonly topicId: string },
): Promise<{ threads: DiscussionThread[]; truncated: boolean }> {
  const { base, read } = await openCourse(store, bridge, input.courseId);
  const raw = await read(
    `${base}/forums/${input.forumId}/topics/${input.topicId}/posts/?pageSize=${DISCUSSION_PAGE_SIZE}&sort=-creationdate`,
  );
  return {
    threads: parseDiscussionThreads(raw),
    truncated: Array.isArray(raw) && raw.length >= DISCUSSION_PAGE_SIZE,
  };
}

async function openCourse(
  store: Pick<SemesterStore, "getSemester">,
  bridge: BrightspaceBridge | null,
  courseId: CourseId,
) {
  const semester = await store.getSemester();
  const course = semester.courses.find((c) => c.id === courseId);
  if (!course) throw new HayzenRpcError("NotFound", "Course not found.");
  const universityId: UniversityId = course.universityId;
  const uni = getUniversity(universityId);
  const org = course.brightspaceOrgId;
  if (semester.origin !== "real" || !isBrightspaceLms(uni) || !org || !/^\d+$/.test(org))
    throw new HayzenRpcError("Unavailable", "This course has no Brightspace discussions.");
  if (!bridge) throw new HayzenRpcError("Unavailable", "Discussions need the Hayzen desktop app.");
  const read = async (path: string): Promise<unknown> => {
    const res = await bridge.fetchJson(universityId, path, AbortSignal.timeout(READ_TIMEOUT_MS));
    if (res.redirectedToSso || res.status === 401 || (res.status === 200 && !res.isJson))
      throw new HayzenRpcError(
        "Unauthorized",
        `Your ${lmsName(uni)} session expired. Sign in again to read discussions.`,
      );
    // 403: the course does not use discussions. 404: a forum without topics.
    if (res.status === 403 || res.status === 404) return [];
    if (res.status !== 200)
      throw new HayzenRpcError(
        "Unavailable",
        res.status
          ? `${lmsName(uni)} returned HTTP ${res.status} for the discussions.`
          : `Could not reach ${lmsName(uni)}.`,
      );
    return res.data;
  };
  return { base: `${LE}/${org}/discussions`, read };
}
