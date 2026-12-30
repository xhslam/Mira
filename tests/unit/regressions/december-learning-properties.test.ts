import { describe, expect, it } from "vitest";
import { conversationPreview } from "../../../src/ai/conversation-preview";
import { createLearningTabGate } from "../../../src/learning/learning-tab-transition";
import { splitMemorizationChunks } from "../../../src/learning/domain/analysis/memorization-chunks";
import { isSentenceSpacingRepair } from "../../../src/learning/domain/analysis/sentence-spacing-repair";

describe("December regression properties", () => {
  it("only inserted spaces may repair joined Latin words, never deleted or replaced letters", () => {
    for (const [left, right] of [
      ["purchased", "from"],
      ["started", "using"],
      ["using", "it"],
      ["quiet", "reading"],
    ] as const) {
      const source = left + right;
      expect(isSentenceSpacingRepair(source, left + " " + right)).toBe(true);
      for (let i = 0; i < source.length; i++) {
        expect(isSentenceSpacingRepair(source, source.slice(0, i) + source.slice(i + 1))).toBe(
          false,
        );
        expect(
          isSentenceSpacingRepair(source, source.slice(0, i) + "#" + source.slice(i + 1)),
        ).toBe(false);
      }
      expect(isSentenceSpacingRepair(source, left + "  " + right)).toBe(false);
    }
  });
  it("semantic chunks are an exact contiguous partition across lengths, punctuation and separators", () => {
    const clauses = [
      "I purchased from your online store",
      "I started using it yesterday",
      "we can take the results into account",
      "although the situation was difficult",
    ];
    for (let n = 1; n <= 15; n++)
      for (const sep of [" ", ", ", "; ", "\u00a0", "\u200b"]) {
        const text =
          Array.from({ length: n }, (_, i) => clauses[i % clauses.length]).join(sep) + ".";
        const chunks = splitMemorizationChunks(text);
        expect(chunks.map((c) => c.text).join("")).toBe(text);
        let previous = 0;
        for (const c of chunks) {
          expect(c.start).toBe(previous);
          expect(c.text).toBe(text.slice(c.start, c.end));
          expect(c.end).toBeGreaterThan(c.start);
          previous = c.end;
        }
        expect(previous).toBe(text.length);
      }
  });
  it("assistant markdown projection is bounded and keeps heading words while user text stays literal", () => {
    for (const marker of ["#", "##", "###", "####", "#####", "######"])
      for (const name of ["Hello", "学习笔记", "Reading progress"]) {
        const raw = marker + " " + name + "\n\n**正文**";
        expect(conversationPreview(raw, "assistant")).toContain(name);
        expect(conversationPreview(raw, "assistant")).not.toContain(marker + " ");
        expect(conversationPreview(raw, "user")).toContain(marker + " " + name);
        expect(Array.from(conversationPreview(raw.repeat(1000), "assistant")).length).toBeLessThan(
          500,
        );
      }
  });
  it("all short repeated tap sequences commit only the latest approved snapshot or no snapshot", async () => {
    for (const approve of [true, false])
      for (const routeChanged of [true, false])
        for (let taps = 1; taps <= 8; taps++) {
          type State = { route: string; version: number };
          let state: State = { route: "library", version: 0 };
          const commits: State[] = [];
          let settle!: (allow: boolean) => void;
          const wait = new Promise<boolean>((resolve) => {
            settle = resolve;
          });
          const run = createLearningTabGate<State>();
          const options = {
            read: () => state,
            ownsRoute: (s: State) => s.route === "library",
            allow: () => wait,
            commit: (s: State) => {
              commits.push(s);
            },
          };
          const calls = Array.from({ length: taps }, () => run(options));
          state = { route: routeChanged ? "home" : "library", version: 1 };
          settle(approve);
          await Promise.all(calls);
          expect(commits).toEqual(approve && !routeChanged ? [state] : []);
        }
  });
});
