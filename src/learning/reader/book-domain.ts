/** Stable positions are based on source sections, not device font or window dimensions. */
export type ReaderBlock =
  | Readonly<{ kind: "text"; text: string; heading: boolean }>
  | Readonly<{ kind: "image"; path: string; alt: string }>;
export type ReaderPage = Readonly<{
  title: string;
  blocks: readonly ReaderBlock[];
  source: "epub" | "text" | "ocr";
}>;
export type ReaderSettings = Readonly<{
  theme: "paper" | "white" | "night";
  fontSize: number;
  lineHeight: number;
  targetLanguage: string;
  ocrLanguage: "mixed" | "en";
}>;
export const defaultReaderSettings: ReaderSettings = {
  theme: "paper",
  fontSize: 20,
  lineHeight: 1.75,
  targetLanguage: "简体中文",
  ocrLanguage: "mixed",
};
export function normalizeReaderSettings(input: Partial<ReaderSettings>): ReaderSettings {
  return {
    theme: input.theme === "night" || input.theme === "white" ? input.theme : "paper",
    fontSize: Number.isFinite(input.fontSize) ? Math.min(34, Math.max(14, input.fontSize!)) : 20,
    lineHeight: Number.isFinite(input.lineHeight)
      ? Math.min(2.2, Math.max(1.4, input.lineHeight!))
      : 1.75,
    targetLanguage:
      typeof input.targetLanguage === "string" && input.targetLanguage.trim()
        ? input.targetLanguage.slice(0, 50)
        : "简体中文",
    ocrLanguage: input.ocrLanguage === "en" ? "en" : "mixed",
  };
}
export function clampFraction(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}
export function progressPercent(page: number, fraction: number, count: number): number {
  if (!Number.isSafeInteger(count) || count <= 0) return 0;
  const index = Number.isFinite(page) ? Math.max(0, Math.min(count - 1, Math.floor(page))) : 0;
  return 100 * ((index + clampFraction(fraction)) / count);
}
/** Foreground time only; a suspended JS clock is never charged to a book. */
export function activeReadingDelta(
  previous: number,
  now: number,
  lastInput: number,
  active: boolean,
): number {
  const delta = now - previous;
  return active &&
    Number.isFinite(delta) &&
    delta > 0 &&
    delta <= 15000 &&
    now >= lastInput &&
    now - lastInput <= 180000
    ? delta
    : 0;
}
export function localReadingDay(now = new Date()): string {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}
export function reflowPdf(raw: string): ReaderBlock[] {
  const cjk = /[\p{Script=Han}，。！？；：、（）《》“”]/u;
  return raw
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/u)
    .map((paragraph) => {
      const lines = paragraph
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .filter(Boolean);
      const pieces: string[] = [];
      for (const line of lines) {
        const previous = pieces.at(-1);
        if (previous && !(cjk.test(previous.at(-1) ?? "") && cjk.test(line[0] ?? "")))
          pieces.push(" ");
        pieces.push(line);
      }
      return { kind: "text" as const, text: pieces.join(""), heading: false };
    })
    .filter((block) => block.text.length > 0);
}
export function paginateBlocks(blocks: readonly ReaderBlock[], title: string): ReaderPage[] {
  const limit = 2200;
  const result: ReaderPage[] = [];
  let current: ReaderBlock[] = [];
  let chars = 0;
  const flush = () => {
    if (current.length) {
      result.push({ title, blocks: current, source: "epub" });
      current = [];
      chars = 0;
    }
  };
  for (const block of blocks) {
    if (block.kind === "image") {
      if (chars > limit / 2) flush();
      current.push(block);
      chars += 800;
      if (chars >= limit) flush();
      continue;
    }
    // Split only exceptionally long blocks. Prefer a nearby whitespace boundary.
    const units = Array.from(block.text);
    let start = 0;
    while (start < units.length) {
      let end = Math.min(units.length, start + limit);
      if (end < units.length) {
        for (let i = end; i > start + limit / 2; i--)
          if (/\s|[。！？]/u.test(units[i - 1] ?? "")) {
            end = i;
            break;
          }
      }
      const part = units.slice(start, end).join("");
      if (chars + part.length > limit && current.length) flush();
      current.push({ kind: "text", text: part, heading: block.heading && start === 0 });
      chars += part.length;
      if (chars >= limit) flush();
      start = end;
    }
  }
  flush();
  return result;
}

/** A parser cannot see a partial asynchronous file copy. */
export async function copyVerifiedBook<
  T extends { readonly exists: boolean; readonly size: number | null },
>(
  source: { readonly size: number | null; copy(destination: T): Promise<void> },
  destination: T,
): Promise<void> {
  const expected = source.size;
  if (expected === null || !Number.isSafeInteger(expected) || expected <= 0)
    throw new Error("电子书原文件大小无效。");
  await source.copy(destination);
  if (!destination.exists || destination.size !== expected) throw new Error("电子书副本校验失败。");
}

/** At most 300 bound parameters, kept under SQLite's lowest common variable limit. */
export function* bookPageInsertBatches(bookId: string, pages: readonly ReaderPage[]) {
  for (let offset = 0; offset < pages.length; offset += 100) {
    const batch = pages.slice(offset, offset + 100);
    const params: (number | string)[] = [];
    batch.forEach((page, index) => params.push(bookId, offset + index, JSON.stringify(page)));
    yield {
      sql:
        "INSERT INTO book_pages(bookId,page,content) VALUES " +
        batch.map(() => "(?,?,?)").join(","),
      params,
    };
  }
}
