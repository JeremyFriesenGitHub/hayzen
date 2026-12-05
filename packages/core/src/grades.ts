import type { Assessment, Course } from "@hayzen/contracts";

export interface GradeSummary {
  readonly totalWeight: number;
  readonly gradedWeight: number;
  readonly earned: number;
  readonly currentPercent: number | null;
  readonly complete: boolean;
  readonly remainingWeight: number;
  readonly requiredForTarget: number | null;
  readonly maximumPossible: number | null;
  readonly unweightedGradedCount: number;
}

export interface GradeSimulation {
  readonly complete: boolean;
  readonly target: number;
  readonly earnedMinimum: number;
  readonly openWeight: number;
  readonly requiredOnOpen: number | null;
  readonly projectedFinal: number | null;
  readonly maximumPossible: number | null;
  readonly minimumPossible: number | null;
  readonly heaviestOpen: Assessment | null;
}

export interface CourseGradesResult {
  readonly summary: GradeSummary;
  readonly simulation: GradeSimulation;
  readonly notes: ReadonlyArray<string>;
  readonly categoryMode: boolean;
  readonly examBlocked: boolean;
  readonly effectiveWeights: Readonly<Record<string, number>>;
}

function flatGradeSummary(assessments: ReadonlyArray<Assessment>, target: number): GradeSummary {
  const totalWeight = assessments.reduce((sum, a) => sum + (a.weight ?? 0), 0);
  const graded = assessments.filter((a) => a.score !== null && a.weight !== null && a.weight > 0);
  const gradedWeight = graded.reduce((sum, a) => sum + (a.weight ?? 0), 0);
  const earned = graded.reduce((sum, a) => sum + ((a.weight ?? 0) * (a.score ?? 0)) / 100, 0);
  const currentPercent = gradedWeight > 0 ? (earned / gradedWeight) * 100 : null;
  const complete = Math.abs(totalWeight - 100) < 0.0001 && assessments.length > 0;
  const remainingWeight = Math.max(0, 100 - gradedWeight);
  const maximumPossible = complete ? Math.min(100, earned + remainingWeight) : null;
  let requiredForTarget: number | null = null;
  if (complete && remainingWeight > 0.0001) {
    const needed = ((target - earned) / remainingWeight) * 100;
    requiredForTarget = needed <= 0 ? 0 : needed > 100 ? 101 : needed;
  }
  const unweightedGradedCount = assessments.filter((a) => a.score !== null && a.weight === null).length;
  return {
    totalWeight,
    gradedWeight,
    earned,
    currentPercent,
    complete,
    remainingWeight,
    requiredForTarget,
    maximumPossible,
    unweightedGradedCount,
  };
}

function flatSimulate(
  assessments: ReadonlyArray<Assessment>,
  target: number,
  scenario: Readonly<Record<string, number | null | undefined>>,
): GradeSimulation {
  const base = flatGradeSummary(assessments, target);
  let earned = 0;
  let openWeight = 0;
  let heaviestOpen: Assessment | null = null;

  for (const a of assessments) {
    const w = a.weight ?? 0;
    const val = a.score ?? scenario[a.id];
    if (val != null) {
      earned += (w * val) / 100;
    } else {
      openWeight += w;
      if (!heaviestOpen || w > (heaviestOpen.weight ?? 0)) {
        heaviestOpen = a;
      }
    }
  }

  const complete = base.complete;
  const minimumPossible = complete ? Math.min(100, earned) : null;
  const maximumPossible = complete ? Math.min(100, earned + openWeight) : null;
  let requiredOnOpen: number | null = null;
  if (complete && openWeight > 0.0001) {
    const needed = ((target - earned) / openWeight) * 100;
    requiredOnOpen = needed <= 0 ? 0 : needed > 100 ? 101 : needed;
  }
  const projectedFinal = complete && openWeight <= 0.0001 ? Math.min(100, earned) : null;

  return {
    complete,
    target,
    earnedMinimum: earned,
    openWeight,
    requiredOnOpen,
    projectedFinal,
    maximumPossible,
    minimumPossible,
    heaviestOpen,
  };
}

/**
 * Deterministic grade calculator and what-if simulator.
 * Evaluates flat weights or confirmed category, drop-lowest, weighted-item, minimum-exam, and bonus rules.
 * Never guesses missing weights or incomplete rules (DESIGN.md rule 7).
 */
export function evaluateCourseGrades(
  course: Course,
  assessments: ReadonlyArray<Assessment>,
  target = 85,
  scenario: Readonly<Record<string, number | null | undefined>> = {},
): CourseGradesResult {
  const rules = course.grading;
  const categories = rules?.categories ?? [];

  if (!rules || (categories.length === 0 && !rules.minimumExam && !rules.bonusPoints)) {
    return {
      summary: flatGradeSummary(assessments, target),
      simulation: flatSimulate(assessments, target, scenario),
      notes: [],
      categoryMode: false,
      examBlocked: false,
      effectiveWeights: Object.fromEntries(assessments.map((a) => [a.id, a.weight ?? 0])),
    };
  }

  const notes: string[] = [];
  const categoryMode = categories.length > 0;
  const totalWeight = categoryMode
    ? categories.reduce((sum, c) => sum + c.weight, 0)
    : flatGradeSummary(assessments, target).totalWeight;
  let complete = categoryMode
    ? Math.abs(totalWeight - 100) < 0.0001 && assessments.length > 0
    : flatGradeSummary(assessments, target).complete;

  if (categoryMode) {
    if (assessments.some((a) => !categories.some((c) => c.id === a.categoryId))) {
      complete = false;
      notes.push("Assign every assessment to a grading category.");
    }
    for (const c of categories) {
      const items = assessments.filter((a) => a.categoryId === c.id);
      if (items.length <= c.dropLowest) {
        complete = false;
        notes.push(`${c.name} needs more items than its drop count.`);
      }
      if (c.expectedItems !== undefined && items.length !== c.expectedItems) {
        complete = false;
        notes.push(`${c.name} has ${items.length} recorded items; the outline expects ${c.expectedItems}.`);
      }
      if (c.itemWeighting === "weighted") {
        const shareSum = items.reduce((sum, a) => sum + (a.categoryWeight ?? 0), 0);
        if (items.some((a) => a.categoryWeight === undefined) || Math.abs(shareSum - 100) > 0.0001) {
          complete = false;
          notes.push(`${c.name} item shares are incomplete or do not total 100%.`);
        }
        if (c.dropLowest > 0) {
          complete = false;
          notes.push(`${c.name} combines unequal item weights and drops; confirmation is needed before projection.`);
        }
      } else if (items.some((a) => a.categoryWeight !== undefined)) {
        complete = false;
        notes.push(`${c.name} has item shares but its weighting rule is not set to weighted.`);
      }
    }
  }

  const exam = rules.minimumExam
    ? assessments.find((a) => a.id === rules.minimumExam?.assessmentId)
    : undefined;
  if (rules.minimumExam && !exam) {
    complete = false;
    notes.push("The minimum-exam rule refers to a missing assessment.");
  }
  if (Math.abs(totalWeight - 100) > 0.0001) {
    notes.push(`Grading weights total ${totalWeight.toFixed(1)}%, rather than 100%.`);
  }

  const valueOf = (a: Assessment, openScore: number) => a.score ?? scenario[a.id] ?? openScore;

  const evaluate = (openScore: number): number => {
    let points = 0;
    if (categoryMode) {
      for (const c of categories) {
        const items = assessments.filter((a) => a.categoryId === c.id);
        if (c.itemWeighting === "weighted") {
          points +=
            (items.reduce((sum, a) => sum + (valueOf(a, openScore) * (a.categoryWeight ?? 0)) / 100, 0) *
              c.weight) /
            100;
        } else {
          const scores = items
            .map((a) => valueOf(a, openScore))
            .sort((a, b) => a - b)
            .slice(c.dropLowest);
          if (scores.length > 0) {
            const avg = scores.reduce((sum, s) => sum + s, 0) / scores.length;
            points += (avg * c.weight) / 100;
          }
        }
      }
    } else {
      points = assessments.reduce((sum, a) => sum + ((a.weight ?? 0) * valueOf(a, openScore)) / 100, 0);
    }
    return Math.min(100, points + (rules.bonusPoints ?? 0));
  };

  let gradedWeight = 0;
  let earned = 0;
  if (categoryMode) {
    for (const c of categories) {
      const all = assessments.filter((a) => a.categoryId === c.id);
      const done = all.filter((a) => a.score !== null);
      if (all.length > 0) {
        if (c.itemWeighting === "weighted") {
          gradedWeight += (c.weight * done.reduce((sum, a) => sum + (a.categoryWeight ?? 0), 0)) / 100;
          earned +=
            (c.weight * done.reduce((sum, a) => sum + ((a.score ?? 0) * (a.categoryWeight ?? 0)) / 100, 0)) /
            100;
        } else {
          gradedWeight += (c.weight * done.length) / all.length;
          earned += (c.weight * done.reduce((sum, a) => sum + (a.score ?? 0), 0)) / all.length / 100;
        }
      }
    }
  } else {
    const base = flatGradeSummary(assessments, target);
    gradedWeight = base.gradedWeight;
    earned = base.earned;
  }

  const pending = assessments.filter((a) => a.score === null);
  const open = pending.filter((a) => scenario[a.id] == null);
  const minimumPossible = complete ? evaluate(0) : null;
  const maximumPossible = complete ? evaluate(100) : null;
  const examValue = exam ? (exam.score ?? scenario[exam.id] ?? null) : null;
  const examBlocked = Boolean(
    rules.minimumExam && examValue !== null && examValue < rules.minimumExam.score,
  );

  const meets = (openScore: number) =>
    evaluate(openScore) >= target - 1e-9 &&
    (!rules.minimumExam || (Boolean(exam) && valueOf(exam!, openScore) >= rules.minimumExam.score));

  let requiredOnOpen: number | null = null;
  if (complete && open.length > 0) {
    if (examBlocked || !meets(100)) {
      requiredOnOpen = 101;
    } else if (meets(0)) {
      requiredOnOpen = 0;
    } else {
      let low = 0;
      let high = 100;
      for (let i = 0; i < 45; i++) {
        const mid = (low + high) / 2;
        if (meets(mid)) high = mid;
        else low = mid;
      }
      requiredOnOpen = high;
    }
  }

  if (examBlocked && rules.minimumExam && exam) {
    notes.push(
      `The ${rules.minimumExam.score}% minimum on ${exam.title} is not met. Weighted totals alone do not satisfy the course rule.`,
    );
  } else if (rules.minimumExam) {
    notes.push(
      `At least ${rules.minimumExam.score}% on ${exam?.title ?? "the specified exam"} is required independently of the weighted total.`,
    );
  }
  if (rules.bonusPoints) {
    notes.push(`${rules.bonusPoints} confirmed bonus percentage points added to the final, capped at 100%.`);
  }

  const effectiveWeight = (a: Assessment): number => {
    const c = categories.find((cat) => cat.id === a.categoryId);
    if (categoryMode && c?.itemWeighting === "weighted") {
      return (c.weight * (a.categoryWeight ?? 0)) / 100;
    }
    if (categoryMode && c) {
      const count = assessments.filter((x) => x.categoryId === c.id).length;
      return c.weight / Math.max(1, count - c.dropLowest);
    }
    return a.weight ?? 0;
  };

  let heaviestOpen: Assessment | null = null;
  for (const a of open) {
    if (!heaviestOpen || effectiveWeight(a) > effectiveWeight(heaviestOpen)) {
      heaviestOpen = a;
    }
  }

  const unweightedGradedCount = categoryMode
    ? assessments.filter((a) => a.score !== null && !categories.some((c) => c.id === a.categoryId)).length
    : assessments.filter((a) => a.score !== null && a.weight === null).length;

  const baseRequired =
    Object.keys(scenario).length === 0
      ? requiredOnOpen
      : evaluateCourseGrades(course, assessments, target, {}).simulation.requiredOnOpen;

  const summary: GradeSummary = {
    totalWeight,
    gradedWeight,
    earned,
    currentPercent: gradedWeight > 0 ? (earned / gradedWeight) * 100 : null,
    complete,
    remainingWeight: Math.max(0, 100 - gradedWeight),
    requiredForTarget: baseRequired,
    maximumPossible: complete ? evaluate(100) : null,
    unweightedGradedCount,
  };

  const simulation: GradeSimulation = {
    complete,
    target,
    earnedMinimum: minimumPossible ?? earned,
    openWeight:
      categoryMode && minimumPossible !== null && maximumPossible !== null
        ? maximumPossible - minimumPossible
        : flatSimulate(assessments, target, scenario).openWeight,
    requiredOnOpen,
    projectedFinal: complete && open.length === 0 ? evaluate(0) : null,
    maximumPossible,
    minimumPossible,
    heaviestOpen,
  };

  return {
    summary,
    simulation,
    notes,
    categoryMode,
    examBlocked,
    effectiveWeights: Object.fromEntries(assessments.map((a) => [a.id, effectiveWeight(a)])),
  };
}
