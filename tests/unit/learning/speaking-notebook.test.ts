import { type SQLInputValue } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import {
  readMistakeNotebook,
  removeMistakeNote,
  saveMistakeNote,
  type MistakeNote,
} from "../../../src/learning/speaking/speaking-notebook";

vi.mock("expo-sqlite", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  return {
    openDatabaseAsync: async () => {
      const db = new DatabaseSync(":memory:");
      return {
        execAsync: async (sql: string) => db.exec(sql),
        runAsync: async (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args),
        getAllAsync: async (sql: string) => db.prepare(sql).all(),
      };
    },
  };
});

describe("local speaking notebook", () => {
  it("saves only the explicit note, orders entries and deletes exactly one row", async () => {
    const first: MistakeNote = {
      id: "first",
      createdAt: "2026-12-06T08:00:00Z",
      mode: "daily",
      topic: "A real story",
      area: "grammar",
      observation: "  I switched tense mid-story. ",
      nextTry: " State when it happened first. ",
    };
    const second: MistakeNote = {
      ...first,
      id: "second",
      createdAt: "2026-12-07T08:00:00Z",
      mode: "interview",
      area: "pronunciation",
      observation: "Self-check: my word ending sounded unclear.",
    };
    expect(await readMistakeNotebook()).toEqual([]);
    await saveMistakeNote({
      ...first,
      unrelatedTranscript: "never persist this",
      uri: "never save",
    } as MistakeNote);
    await saveMistakeNote(second);
    expect(await readMistakeNotebook()).toEqual([
      { ...second, nextTry: second.nextTry.trim() },
      { ...first, observation: first.observation.trim(), nextTry: first.nextTry.trim() },
    ]);
    await removeMistakeNote("first");
    expect((await readMistakeNotebook()).map(({ id }) => id)).toEqual(["second"]);
    await expect(saveMistakeNote({ ...first, observation: " " })).rejects.toThrow();
    await expect(saveMistakeNote({ ...first, nextTry: "x".repeat(281) })).rejects.toThrow();
    await removeMistakeNote("second");
    expect(await readMistakeNotebook()).toEqual([]);
  });
});
