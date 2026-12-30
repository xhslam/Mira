import type { FileEntry } from "../workspace/workspace-adapter";
import { parseWorkspacePath } from "../workspace/workspace-path";

export type NoteFolderSummary = Readonly<{
  path: string;
  name: string;
  depth: number;
  count: number;
}>;

export type NoteMoveTarget =
  Readonly<{ ok: true; path: string }> | Readonly<{ ok: false; code: "SAME" | "INVALID" }>;

export function isNoteFileEntry(entry: FileEntry): boolean {
  return (
    entry.kind === "file" &&
    /\.(?:md|markdown|mdown|mkd)$/iu.test(entry.path) &&
    !/\.excalidraw\.md$/iu.test(entry.path)
  );
}

export function noteParentFolder(path: string): string | null {
  const separator = path.lastIndexOf("/");
  return separator < 0 ? null : path.slice(0, separator);
}

export function noteFilesInFolder(
  entries: readonly FileEntry[],
  folder: string | null,
): readonly FileEntry[] {
  return Object.freeze(
    entries
      .filter(isNoteFileEntry)
      .filter((entry) => noteParentFolder(entry.path) === folder)
      .sort((left, right) => left.name.localeCompare(right.name)),
  );
}

function summarizeFolders(
  entries: readonly FileEntry[],
  notes: readonly FileEntry[],
  compare: (left: string, right: string) => number = (left, right) => left.localeCompare(right),
): readonly NoteFolderSummary[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === "directory") counts.set(entry.path, 0);
  }
  // Count each note for its exact slash-delimited ancestors, never a string-prefix neighbour.
  for (const { path } of notes) {
    for (let end = path.indexOf("/"); end >= 0; end = path.indexOf("/", end + 1)) {
      const ancestor = path.slice(0, end);
      counts.set(ancestor, (counts.get(ancestor) ?? 0) + 1);
    }
  }

  return Object.freeze(
    [...counts]
      .sort(([left], [right]) => compare(left, right))
      .map(([path, count]) => {
        const parts = path.split("/");
        return Object.freeze({ path, name: parts.at(-1) ?? path, depth: parts.length - 1, count });
      }),
  );
}

export function noteFolderSummaries(entries: readonly FileEntry[]): readonly NoteFolderSummary[] {
  return summarizeFolders(entries, entries.filter(isNoteFileEntry));
}

const NO_FILES: readonly FileEntry[] = Object.freeze([]);

export function createSidebarNoteIndex(entries: readonly FileEntry[]) {
  const notes = entries.filter(isNoteFileEntry);
  const direct = new Map<string | null, FileEntry[]>();
  for (const entry of notes) {
    const parent = noteParentFolder(entry.path);
    const bucket = direct.get(parent);
    if (bucket) bucket.push(entry);
    else direct.set(parent, [entry]);
  }
  // Match localeCompare's default collation, without constructing collation state per comparison.
  const compare =
    typeof Intl.Collator === "function"
      ? new Intl.Collator().compare
      : (a: string, b: string) => a.localeCompare(b);
  // Sort only directories the UI actually expands. Repeated lookups are immutable and O(1).
  const sorted = new Map<string | null, readonly FileEntry[]>();

  return Object.freeze({
    noteCount: notes.length,
    folders: summarizeFolders(entries, notes, compare),
    filesInFolder: (folder: string | null): readonly FileEntry[] => {
      const cached = sorted.get(folder);
      if (cached) return cached;
      const bucket = direct.get(folder);
      if (!bucket) return NO_FILES;
      const result = Object.freeze(bucket.sort((left, right) => compare(left.name, right.name)));
      sorted.set(folder, result);
      return result;
    },
  });
}

export function noteMoveTargetPath(path: string, folder: string | null): NoteMoveTarget {
  const name = path.split("/").at(-1);
  if (!name) return Object.freeze({ ok: false, code: "INVALID" });
  const target = folder ? `${folder}/${name}` : name;
  if (target === path) return Object.freeze({ ok: false, code: "SAME" });
  const parsed = parseWorkspacePath(target);
  return parsed.ok
    ? Object.freeze({ ok: true, path: parsed.value })
    : Object.freeze({ ok: false, code: "INVALID" });
}
