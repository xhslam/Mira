// Node 22.15+ (or 24). Pass a clean pre-optimization checkout as the single argument.
// Measures JS data preparation called by GlobalSidebar, not filesystem access, rendering or device latency.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

if (!process.argv[2]) throw new Error("Pass the path to the baseline checkout");
registerHooks({
  resolve(specifier, context, resolve) {
    return resolve(
      specifier.startsWith(".") && !path.extname(specifier) ? specifier + ".ts" : specifier,
      context,
    );
  },
});
const collapsed = process.argv.includes("--collapsed");
const modulePath = "src/app/note-file-management.ts";
const before = await import(pathToFileURL(path.resolve(process.argv[2], modulePath)));
const after = await import(pathToFileURL(path.resolve(import.meta.dirname, "..", modulePath)));

function fixture(notes, chapters) {
  const entries = Array.from({ length: notes }, (_, index) => {
    const chapter = index % chapters;
    const name = "笔记-" + ((index * 97) % notes) + ".md";
    return {
      path: "book-" + (chapter % 10) + "/chapter-" + chapter + "/" + name,
      name,
      kind: "file",
      size: 20,
      modifiedAt: null,
      contentType: "text/markdown",
    };
  });
  return entries;
}

function baseline(entries) {
  const noteCount = entries.filter(before.isNoteFileEntry).length;
  const folders = before.noteFolderSummaries(entries);
  // The old GlobalSidebar calls noteFilesInFolder even for collapsed folders.
  const all = folders.map(({ path }) => before.noteFilesInFolder(entries, path));
  return { noteCount, folders, files: collapsed ? all.slice(0, 3) : all };
}
function candidate(entries) {
  const { noteCount, folders, filesInFolder } = after.createSidebarNoteIndex(entries);
  return {
    noteCount,
    folders,
    files: (collapsed ? folders.slice(0, 3) : folders).map(({ path }) => filesInFolder(path)),
  };
}
function sample(fn, input) {
  const start = performance.now();
  const output = fn(input);
  const elapsed = performance.now() - start;
  assert.equal(output.noteCount, input.length);
  return elapsed;
}
for (const [notes, chapters] of [
  [100, 5],
  [1000, 50],
  [10000, 500],
]) {
  const entries = fixture(notes, chapters);
  // Verify exact summaries, counts, and ordered direct children for every folder, outside the timer.
  assert.deepEqual(baseline(entries), candidate(entries));
  sample(baseline, entries);
  sample(candidate, entries);
  const b = [],
    a = [];
  for (let i = 0; i < 7; i++) {
    if (i % 2 === 0) {
      b.push(sample(baseline, entries));
      a.push(sample(candidate, entries));
    } else {
      a.push(sample(candidate, entries));
      b.push(sample(baseline, entries));
    }
  }
  const median = (series) => [...series].sort((x, y) => x - y)[3];
  console.log(
    JSON.stringify({
      node: process.version,
      scenario: collapsed ? "3 expanded folders" : "all expanded folders",
      notes,
      chapters,
      baselineMs: b,
      candidateMs: a,
      medianBeforeMs: median(b),
      medianAfterMs: median(a),
      speedup: median(b) / median(a),
    }),
  );
}
