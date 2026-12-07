import { describe, expect, it } from "vitest";

import { createSidebarNoteIndex, noteFolderSummaries } from "../../../src/app/note-file-management";
import type { FileEntry } from "../../../src/workspace/workspace-adapter";
import { parseWorkspacePath } from "../../../src/workspace/workspace-path";

function entry(path: string, kind: FileEntry["kind"]): FileEntry {
  const parsed = parseWorkspacePath(path);
  if (!parsed.ok) throw new Error("Invalid fixture");
  return Object.freeze({
    path: parsed.value,
    name: path.split("/").at(-1)!,
    kind,
    size: null,
    modifiedAt: null,
    contentType: null,
  });
}

describe("note sidebar index", () => {
  it("agrees with declarative filtering on all ordered triples of mixed and duplicate entries", () => {
    const fixtures = [
      entry("纸/empty", "directory"),
      entry("a", "directory"),
      entry("b.MD", "file"),
      entry("a/a.md", "file"),
      entry("a/nested/c.mdown", "file"),
      entry("aa/b.markdown", "file"),
      entry("a/sketch.EXCALIDRAW.MD", "file"),
      entry("a/txt.json", "file"),
      entry("a/A.mkd", "file"),
    ];
    const check = (entries: readonly FileEntry[]) => {
      const notes = entries.filter(
        (e) =>
          e.kind === "file" &&
          /\.(md|markdown|mdown|mkd)$/i.test(e.path) &&
          !e.path.toLowerCase().endsWith(".excalidraw.md"),
      );
      const dirs = new Set(
        entries.filter((e) => e.kind === "directory").map((e) => String(e.path)),
      );
      for (const note of notes) {
        const parts = note.path.split("/");
        for (let n = 1; n < parts.length; n++) dirs.add(parts.slice(0, n).join("/"));
      }
      const folders = [...dirs]
        .sort((a, b) => a.localeCompare(b))
        .map((path) => ({
          path,
          name: path.split("/").at(-1),
          depth: path.split("/").length - 1,
          count: notes.filter((e) => e.path.startsWith(path + "/")).length,
        }));
      const idx = createSidebarNoteIndex(entries);
      expect(idx.noteCount).toBe(notes.length);
      expect(idx.folders).toEqual(folders);
      expect(noteFolderSummaries(entries)).toEqual(folders);
      expect(Object.isFrozen(idx.folders)).toBe(true);
      for (const path of [null, ...dirs, "missing"]) {
        const expected = notes
          .filter((e) => (e.path.split("/").slice(0, -1).join("/") || null) === path)
          .sort((a, b) => a.name.localeCompare(b.name));
        expect(idx.filesInFolder(path)).toEqual(expected);
        expect(Object.isFrozen(idx.filesInFolder(path))).toBe(true);
      }
    };
    check(Object.freeze([]));
    for (const a of fixtures)
      for (const b of fixtures) for (const c of fixtures) check(Object.freeze([a, b, c]));
  });
});
