import { describe, expect, it } from "vitest";
import { createManualLearningResource } from "../../../src/learning/craft-resource";
import {
  canRepairSentenceSpacing,
  createSentenceSpacingRepair,
  isSentenceSpacingRepair,
  normalizeSentenceSpacingRepairs,
  projectCorrectedSpacingRoles,
  rebaseSpacingAnchor,
  replaceSentenceSpacingRepair,
  sentenceWithCorrectedSpacing,
} from "../../../src/learning/domain/analysis/sentence-spacing-repair";
import { memorizationChunks } from "../../../src/learning/domain/analysis/memorization-chunks";
import { practiceSentencePieces } from "../../../src/learning/domain/analysis/sentence-spacing";
import {
  createInitialLearningSnapshot,
  normalizeLearningSnapshot,
} from "../../../src/learning/learning-types";
import { deleteLearningResource } from "../../../src/learning/learning-session";

const short = "It isthese problems that have caused me a great deal of inconvenience.";
const long =
  "I am writing this letter for the purpose of making a complaint about the smart watch I purchasedfrom your online store last week.";
const resource = createManualLearningResource({
  id: "complaint",
  title: "Complaint",
  content: short + " " + long,
  now: "2026-12-11",
});

describe("a supervised spacing repair over an already stored practice sentence", () => {
  it("fixes the actual screenshot forms in both the regular and chunk reader without overwriting the cue", () => {
    const [shortCue, longCue] = resource.sentences;
    const repairA = createSentenceSpacingRepair(
      resource,
      shortCue!,
      short.replace("isthese", "is these"),
    )!;
    const repairB = createSentenceSpacingRepair(
      resource,
      longCue!,
      long.replace("purchasedfrom", "purchased from"),
    )!;
    const presentedA = sentenceWithCorrectedSpacing(resource, shortCue!, [repairA, repairB]);
    const presentedB = sentenceWithCorrectedSpacing(resource, longCue!, [repairA, repairB]);
    const unitsA = memorizationChunks(resource, presentedA);
    const unitsB = memorizationChunks(resource, presentedB);
    expect(unitsA).toHaveLength(1);
    expect(unitsA[0]?.text).toContain("It is these problems");
    expect(unitsB).toHaveLength(2);
    expect(unitsB[1]?.text).toContain("I purchased from your online store last week.");
    expect(practiceSentencePieces(unitsB[1]!.text).map((piece) => piece.word)).toEqual(
      expect.arrayContaining(["purchased", "from"]),
    );
    expect(resource.sentences.map((sentence) => sentence.text)).toEqual([short, long]);
    expect(presentedB.id).toBe(longCue!.id);
    expect(presentedB.translation).toBe(longCue!.translation);
  });

  it("persists only explicit additions, restores the source, and ignores stale reimports", () => {
    const cue = resource.sentences[0]!;
    const repair = createSentenceSpacingRepair(
      resource,
      cue,
      short.replace("isthese", "is these"),
    )!;
    const snapshot = {
      ...createInitialLearningSnapshot(),
      resources: [resource],
      sentenceSpacingRepairs: replaceSentenceSpacingRepair([], cue, repair),
    };
    const loaded = normalizeLearningSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(loaded.sentenceSpacingRepairs).toEqual([repair]);
    const obsolete = { ...cue, text: cue.text + " Again." };
    expect(sentenceWithCorrectedSpacing(resource, obsolete, [repair])).toBe(obsolete);
    expect(
      sentenceWithCorrectedSpacing(
        resource,
        cue,
        replaceSentenceSpacingRepair([repair], cue, null),
      ),
    ).toBe(cue);
    expect(deleteLearningResource(loaded, resource.id).sentenceSpacingRepairs).toEqual([]);
    expect(normalizeSentenceSpacingRepairs([{ ...repair, text: "Completely replaced." }])).toEqual(
      [],
    );
  });

  it("disallows replacing words, punctuation and already existing spacing", () => {
    expect(isSentenceSpacingRepair(short, short)).toBe(false);
    expect(isSentenceSpacingRepair(short, short.replace("isthese", "are those"))).toBe(false);
    expect(isSentenceSpacingRepair(short, short.replace("isthese", "is  these"))).toBe(false);
    expect(isSentenceSpacingRepair(short, short.replace("It ", "It\n"))).toBe(false);
    expect(isSentenceSpacingRepair(short, short.replace(".", " ."))).toBe(false);
    expect(
      isSentenceSpacingRepair(
        short,
        short.replace("isthese", "is these").replace("a great", "agreat"),
      ),
    ).toBe(false);
    expect(canRepairSentenceSpacing(resource, { ...resource.sentences[0]!, startMs: 0 })).toBe(
      false,
    );
    expect(
      canRepairSentenceSpacing({ ...resource, mediaKind: "audio" }, resource.sentences[0]!),
    ).toBe(false);
  });

  it("keeps the reading anchor on the same characters even when a repair precedes a chunk", () => {
    const raw = "Thiswatch worked for only a few days.";
    const fixed = "This watch worked for only a few days.";
    expect(rebaseSpacingAnchor(raw, fixed, raw.indexOf("worked"))).toBe(fixed.indexOf("worked"));
    expect(rebaseSpacingAnchor(fixed, raw, fixed.indexOf("only"))).toBe(raw.indexOf("only"));
  });

  it("projects existing grammar role colors to the same letters plus confirmed blanks", () => {
    const roles = [
      { text: "I purchased", role: "predicate" },
      { text: "from the store.", role: "adverbial" },
    ] as const;
    expect(projectCorrectedSpacingRoles(roles, "I purchased from the store.")).toEqual([
      { text: "I purchased", role: "predicate" },
      { text: " from the store.", role: "adverbial" },
    ]);
  });
});
