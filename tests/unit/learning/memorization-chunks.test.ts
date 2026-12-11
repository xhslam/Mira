import { describe, expect, it } from "vitest";
import {
  adjacentMemorizationStep,
  memorizationChunks,
  memorizationCursor,
  resolveMemorizationChunk,
  sliceMemorizationRoles,
  splitMemorizationChunks,
} from "../../../src/learning/domain/analysis/memorization-chunks";
import { createManualLearningResource } from "../../../src/learning/craft-resource";
import { learningPassage, openLearningResource } from "../../../src/learning/learning-session";
import {
  createInitialLearningSnapshot,
  normalizeLearningSnapshot,
} from "../../../src/learning/learning-types";

const purchase =
  "I am writing this letter for the purpose of making a complaint about the smart watch I purchased from your online store last week.";
const fault =
  "To be specific, the watch stopped working properly just three days after I started using it, with the screen frequently freezing and the battery draining unusually fast.";

describe("short memorization units over original learning sentences", () => {
  it("partitions the two original examples into lossless groups at natural boundaries", () => {
    const fragments = [purchase, fault].map(splitMemorizationChunks);
    expect(fragments.map((pieces) => pieces.map((piece) => piece.text.trim()))).toEqual([
      [
        "I am writing this letter for the purpose of making a complaint",
        "about the smart watch I purchased from your online store last week.",
      ],
      [
        "To be specific, the watch stopped working properly",
        "just three days after I started using it,",
        "with the screen frequently freezing and the battery draining unusually fast.",
      ],
    ]);
    for (const [i, pieces] of fragments.entries()) {
      expect(pieces.map(({ text }) => text).join("")).toBe([purchase, fault][i]);
      expect(pieces.map(({ start }) => start)).toEqual([
        0,
        ...pieces.slice(0, -1).map(({ end }) => end),
      ]);
      expect(pieces.every(({ text }) => text.trim().split(/\s+/u).length >= 6)).toBe(true);
    }
  });

  it("keeps short sentences and hyphenated compounds intact", () => {
    const original = "I can't forget that state-of-the-art smartwatch.";
    expect(splitMemorizationChunks(original)).toEqual([
      { start: 0, end: original.length, text: original },
    ]);
    const long =
      "Buying another state-of-the-art watch seemed like the only reasonable option after three months, but the original store replaced mine immediately without asking for any more money.";
    const parts = splitMemorizationChunks(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.some(({ text }) => text.includes("state-of-the-art"))).toBe(true);
    expect(parts.map(({ text }) => text).join("")).toBe(long);
  });

  it("does not cut dates, fixed connectors, phrasal verbs or spelled numbers in half", () => {
    const examples = [
      [
        "I started using the watch on Friday, December 6, 2024, and it stopped working two days later.",
        "Friday, December 6, 2024",
      ],
      [
        "I tried to contact customer service several times in order to find out what had happened to my order.",
        "in order to",
      ],
      [
        "We have worked very hard to come up with a solution that takes into account the needs of local students.",
        "come up with",
      ],
      [
        "I paid more than one hundred and twenty dollars for the watch I ordered from the shop on Saturday.",
        "one hundred and twenty",
      ],
    ] as const;
    for (const [source, fixedPhrase] of examples) {
      const chunks = splitMemorizationChunks(source);
      expect(chunks.some(({ text }) => text.includes(fixedPhrase))).toBe(true);
      expect(chunks.map(({ text }) => text).join("")).toBe(source);
    }
  });

  it("uses the English cue even when a mixed source has a Chinese title", () => {
    const mixed = createManualLearningResource({
      id: "mixed",
      title: "",
      content: `实用英语。 ${purchase}`,
      now: "2026-12-11",
    });
    expect(mixed.language).toBe("zh-CN");
    expect(memorizationChunks(mixed, mixed.sentences[0]!)).toHaveLength(1);
    expect(memorizationChunks(mixed, mixed.sentences[1]!)).toHaveLength(2);
  });

  it("reads old resources immediately; restores the chunk cursor but never substitutes a stored cue ID", () => {
    const resource = createManualLearningResource({
      id: "already-imported",
      title: "Complaint",
      content: purchase + " " + fault,
      now: "2026-12-11T00:00:00.000Z",
    });
    const base = createInitialLearningSnapshot();
    const raw = { ...base, resources: [resource] };
    const practicing = openLearningResource(raw, resource.id);
    const original = learningPassage(practicing, resource).sentences[0]!;
    const chunks = memorizationChunks(resource, original);
    const cursor = memorizationCursor(original, chunks[1]!.start);
    const saved = normalizeLearningSnapshot(
      JSON.parse(
        JSON.stringify({
          ...practicing,
          ui: { ...practicing.ui, memorizationCursor: cursor },
        }),
      ),
    );
    expect(openLearningResource(saved, resource.id).ui.memorizationCursor).toEqual(cursor);
    expect(saved.ui.selectedSentenceId).toBe(original.id);
    expect(resolveMemorizationChunk(chunks, original, saved.ui.memorizationCursor)).toBe(1);
    expect(
      resolveMemorizationChunk(chunks, { ...original, text: original.text + " " }, cursor),
    ).toBe(0);
    expect(resolveMemorizationChunk(chunks, { ...original, id: "another-sentence" }, cursor)).toBe(
      0,
    );
    expect(resolveMemorizationChunk(chunks, original, { ...cursor, start: -1 })).toBe(0);
  });

  it("walks forward and backward across short and long sentences without phantom cues", () => {
    const resource = createManualLearningResource({
      id: "progress",
      title: "Complaint",
      content: `${purchase} Thanks! ${fault}`,
      now: "2026-12-11",
    });
    const [first, middle, last] = resource.sentences;
    const step = (sentence: typeof first, index: number, offset: -1 | 1, whole = false) =>
      adjacentMemorizationStep(
        resource,
        resource.sentences,
        sentence!,
        memorizationChunks(resource, sentence!),
        index,
        offset,
        whole,
      );
    const firstTail = memorizationChunks(resource, first!)[1]!;
    expect(step(first, 0, -1)).toBeNull();
    expect(step(first, 0, 1)).toEqual({ sentence: first, chunk: firstTail });
    expect(step(first, 1, 1)).toEqual({ sentence: middle, chunk: null });
    expect(step(middle, 0, -1)).toEqual({ sentence: first, chunk: firstTail });
    expect(step(middle, 0, 1)).toEqual({
      sentence: last,
      chunk: memorizationChunks(resource, last!)[0],
    });
    expect(step(last, 2, 1)).toBeNull();
    expect(step(first, 0, 1, true)).toEqual({ sentence: middle, chunk: null });
  });

  it("never rechunks media or timed cues and slices exact grammar spans instead of reparsing", () => {
    const resource = createManualLearningResource({
      id: "r",
      title: "",
      content: purchase,
      now: "2026-12-11",
    });
    const original = resource.sentences[0]!;
    expect(memorizationChunks({ ...resource, mediaKind: "video" }, original)).toHaveLength(1);
    expect(memorizationChunks(resource, { ...original, startMs: 0 })).toHaveLength(1);
    expect(
      memorizationChunks(resource, { ...original, sourceAudioUri: "file://sentence" }),
    ).toHaveLength(1);
    const chunk = memorizationChunks(resource, original)[1]!;
    const tail = sliceMemorizationRoles(
      [
        { text: "I ", role: "subject" },
        { text: purchase.slice(2), role: "predicate" },
      ],
      chunk,
    );
    expect(tail).toEqual([{ text: chunk.text, role: "predicate" }]);
  });
});
