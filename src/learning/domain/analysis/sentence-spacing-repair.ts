import type { LearningResource, LearningSentence } from "../../learning-types";

export type SentenceSpacingRepair = Readonly<{
  resourceId: string;
  sentenceId: string;
  source: string;
  text: string;
}>;

const MAX_EDIT_LENGTH = 8_000;
const LATIN = /\p{Script=Latin}/u;

/** Only admit newly inserted ASCII blanks within an existing Latin word run. */
export function isSentenceSpacingRepair(source: string, edited: string): boolean {
  if (source === edited || source.length > MAX_EDIT_LENGTH || edited.length > MAX_EDIT_LENGTH)
    return false;
  let i = 0;
  for (let j = 0; j < edited.length; j++) {
    if (source[i] === edited[j]) {
      i++;
      continue;
    }
    if (
      edited[j] !== " " ||
      !LATIN.test(source[i - 1] ?? "") ||
      !LATIN.test(source[i] ?? "") ||
      edited[j - 1] === " " ||
      edited[j + 1] === " "
    )
      return false;
  }
  return i === source.length;
}

export function canRepairSentenceSpacing(resource: LearningResource, cue: LearningSentence) {
  return (
    (!resource.mediaKind || resource.mediaKind === "text") &&
    !resource.mediaUri &&
    !cue.sourceAudioUri &&
    cue.startMs === null &&
    cue.endMs === null &&
    cue.text.length <= MAX_EDIT_LENGTH &&
    LATIN.test(cue.text)
  );
}

export function createSentenceSpacingRepair(
  resource: LearningResource,
  cue: LearningSentence,
  edited: string,
): SentenceSpacingRepair | null {
  if (
    resource.id !== cue.resourceId ||
    !canRepairSentenceSpacing(resource, cue) ||
    !isSentenceSpacingRepair(cue.text, edited)
  )
    return null;
  return Object.freeze({
    resourceId: resource.id,
    sentenceId: cue.id,
    source: cue.text,
    text: edited,
  });
}

export function normalizeSentenceSpacingRepairs(value: unknown): readonly SentenceSpacingRepair[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  return Object.freeze(
    value.flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const record = item as Partial<SentenceSpacingRepair>;
      if (
        typeof record.resourceId !== "string" ||
        typeof record.sentenceId !== "string" ||
        typeof record.source !== "string" ||
        typeof record.text !== "string" ||
        !isSentenceSpacingRepair(record.source, record.text)
      )
        return [];
      return [
        Object.freeze({
          resourceId: record.resourceId,
          sentenceId: record.sentenceId,
          source: record.source,
          text: record.text,
        }),
      ];
    }),
  );
}

export function replaceSentenceSpacingRepair(
  repairs: readonly SentenceSpacingRepair[],
  cue: LearningSentence,
  repair: SentenceSpacingRepair | null,
): readonly SentenceSpacingRepair[] {
  const others = repairs.filter(
    (item) => item.resourceId !== cue.resourceId || item.sentenceId !== cue.id,
  );
  return Object.freeze(repair ? [...others, repair] : others);
}

/** The correction is a reversible presentation overlay, never a new stored cue. */
export function sentenceWithCorrectedSpacing(
  resource: LearningResource,
  cue: LearningSentence,
  repairs: readonly SentenceSpacingRepair[],
): LearningSentence {
  if (!repairs.length || !canRepairSentenceSpacing(resource, cue)) return cue;
  const repair = repairs.find(
    (item) =>
      item.resourceId === resource.id && item.sentenceId === cue.id && item.source === cue.text,
  );
  return repair ? { ...cue, text: repair.text } : cue;
}

/** Keep role boundaries in the original cue while adding blanks to the display copy. */
export function projectCorrectedSpacingRoles(
  roles: readonly Readonly<{ text: string; role: import("./sentence-components").SentenceRole }>[],
  corrected: string,
) {
  let cursor = 0;
  return roles.map(({ text, role }) => {
    const start = cursor;
    for (const char of text) {
      if (char !== " " && corrected[cursor] === " ") cursor++;
      cursor += char.length;
    }
    return { text: corrected.slice(start, cursor), role };
  });
}

/** Map the current reading anchor across a confirmed blank-only change. */
export function rebaseSpacingAnchor(before: string, after: string, start: number): number {
  let remaining = before.slice(0, start).replace(/ /gu, "").length;
  if (!remaining) return 0;
  for (let index = 0; index < after.length; index++) {
    if (after[index] === " ") continue;
    if (remaining-- === 0) return index;
  }
  return Math.max(0, after.length - 1);
}
