import { describe, expect, it } from "vitest";
import { zipSync, unzipSync, strToU8 } from "fflate";
import { readEpub } from "../../../../src/learning/reader/epub";
import {
  activeReadingDelta,
  copyVerifiedBook,
  bookPageInsertBatches,
  progressPercent,
  reflowPdf,
  paginateBlocks,
} from "../../../../src/learning/reader/book-domain";

const fixture = () =>
  zipSync({
    "META-INF/container.xml": strToU8(
      '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    ),
    "OPS/book.opf": strToU8(
      '<package><metadata><dc:title>Practice book</dc:title><dc:creator>A. Reader</dc:creator></metadata><manifest><item id="b" href="b.xhtml"/><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    ),
    "OPS/a.xhtml": strToU8(
      "<html><head><title>Ignore</title></head><body><h1>Chapter One</h1><p>I purchased <em>from your online store</em>.</p><script>steal()</script><p>中文内容。</p></body></html>",
    ),
    "OPS/b.xhtml": strToU8(
      '<html><body><p>Second chapter.</p><img src="art.png" alt="Picture"/></body></html>',
    ),
    "OPS/art.png": new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
  });
describe("reader safety and invariants", () => {
  it("uses EPUB spine order, decodes text and preserves spaces, ignores scripts", () => {
    const book = readEpub(fixture(), "fallback");
    expect(book.title).toBe("Practice book");
    const text = book.pages
      .flatMap((p) => p.blocks)
      .map((b) => (b.kind === "image" ? b.alt : b.text))
      .join("\n");
    expect(text).toContain("I purchased from your online store.");
    expect(text.indexOf("Chapter One")).toBeLessThan(text.indexOf("Second chapter"));
    expect(text).not.toContain("steal()");
    expect(book.images.size).toBe(1);
  });
  it("rejects invalid ZIP and missing spine", () => {
    expect(() => readEpub(new Uint8Array([1, 2]), "bad")).toThrow();
    expect(() => readEpub(zipSync({ hello: strToU8("x") }), "bad")).toThrow();
  });
  it("reflows OCR lines without joining English words", () => {
    expect(reflowPdf("I purchased\nfrom your online store.\n\n我正在\n阅读。")).toEqual([
      { kind: "text", text: "I purchased from your online store.", heading: false },
      { kind: "text", text: "我正在阅读。", heading: false },
    ]);
  });
  it("reading progress always bounded and monotonic within a fixed page count", () => {
    for (let n = 1; n < 40; n++) {
      let last = 0;
      for (let i = 0; i < n; i++)
        for (let j = 0; j <= 10; j++) {
          const p = progressPercent(i, j / 10, n);
          expect(p).toBeGreaterThanOrEqual(last);
          expect(p).toBeLessThanOrEqual(100);
          last = p;
        }
      expect(last).toBe(100);
    }
    expect(progressPercent(-1, NaN, 0)).toBe(0);
  });
  it("does not count background, stale or clock-reversed intervals", () => {
    expect(activeReadingDelta(1000, 6000, 1000, true)).toBe(5000);
    expect(activeReadingDelta(1000, 6000, 1000, false)).toBe(0);
    expect(activeReadingDelta(6000, 1000, 1000, true)).toBe(0);
    expect(activeReadingDelta(1000, 1000000, 1000, true)).toBe(0);
    expect(activeReadingDelta(200000, 205000, 0, true)).toBe(0);
  });
  it("pages long content without dropping or duplicating characters", () => {
    const text = "甲乙丙".repeat(4000);
    const p = paginateBlocks([{ kind: "text", text, heading: false }], "chapter");
    expect(p.length).toBeGreaterThan(1);
    expect(
      p
        .flatMap((x) => x.blocks)
        .map((x) => (x.kind === "text" ? x.text : ""))
        .join(""),
    ).toBe(text);
  });
});

describe("reader adversarial documents and clocks", () => {
  it("rejects archive escape paths before extracting a file", () => {
    expect(() => readEpub(zipSync({ "../escape.xhtml": strToU8("bad") }), "bad")).toThrow(/不安全/);
  });
  it("never requests external URLs or executes HTML content", () => {
    const original = fixture();
    // Rebuild a normal container with hostile XHTML, which remains plain reader data.
    const entries = unzipSync(original);
    entries["OPS/a.xhtml"] = strToU8(
      '<html><body><p>Visible text.</p><img src="https://example.com/private.jpg" alt="External picture"/><iframe src="file:///private"/><script>alert(1)</script><p hidden>secret</p></body></html>',
    );
    const book = readEpub(zipSync(entries), "sample");
    const content = JSON.stringify(book.pages);
    expect(content).toContain("Visible text.");
    expect(content).not.toContain("https://");
    expect(content).not.toContain("alert(1)");
    expect(content).not.toContain("secret");
  });
  it("preserves word boundaries for every pair of wrapped Latin tokens", () => {
    for (const a of ["purchased", "started", "using", "hello", "the"])
      for (const b of ["from", "using", "it", "world", "book"]) {
        const blocks = reflowPdf(a + "\n" + b);
        expect(blocks).toEqual([{ kind: "text", text: a + " " + b, heading: false }]);
      }
  });
  it("rejects stale ticks and caps foreground reading during arbitrary idle intervals", () => {
    for (let delta = -20000; delta <= 20000; delta += 137) {
      const ms = activeReadingDelta(90000, 90000 + delta, 80000, true);
      expect(ms).toBeGreaterThanOrEqual(0);
      expect(ms).toBeLessThanOrEqual(15000);
      expect(activeReadingDelta(90000, 90000 + delta, 80000, false)).toBe(0);
    }
  });
});

it("does not parse an EPUB or PDF before the asynchronous native copy resolves", async () => {
  for (const bytes of [1, 6270, 120805]) {
    let resolveCopy!: () => void;
    const file = { exists: false, size: 0 };
    let finished = false;
    const promise = copyVerifiedBook(
      {
        size: bytes,
        copy: async () =>
          new Promise<void>((resolve) => {
            resolveCopy = () => {
              file.exists = true;
              file.size = bytes;
              resolve();
            };
          }),
      },
      file,
    ).then(() => {
      finished = true;
    });
    await Promise.resolve();
    expect(finished).toBe(false);
    resolveCopy();
    await promise;
    expect(finished).toBe(true);
    await expect(
      copyVerifiedBook({ size: bytes, copy: async () => {} }, { exists: true, size: bytes - 1 }),
    ).rejects.toThrow(/校验/);
  }
});

it("batch insert equals the serial page projection for every boundary size and binds all values", () => {
  for (const count of [0, 1, 2, 99, 100, 101, 199, 200, 201, 1000]) {
    const pages = Array.from({ length: count }, (_, i) => ({
      title: "章" + i,
      blocks: [{ kind: "text" as const, text: "quote'; -- " + i, heading: false }],
      source: "epub" as const,
    }));
    const batches = Array.from(bookPageInsertBatches("book-id", pages));
    expect(batches.length).toBe(Math.ceil(count / 100));
    const entries = batches.flatMap((batch) => {
      expect(batch.params.length).toBeLessThanOrEqual(300);
      expect(batch.sql.match(/\?/g)?.length).toBe(batch.params.length);
      expect(batch.sql).not.toContain("quote");
      const out: unknown[] = [];
      for (let i = 0; i < batch.params.length; i += 3)
        out.push([batch.params[i], batch.params[i + 1], JSON.parse(String(batch.params[i + 2]))]);
      return out;
    });
    expect(entries).toEqual(pages.map((page, i) => ["book-id", i, page]));
  }
});

it("keeps the immersive restore control in the safe-area layout instead of absolute system-bar overlap", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../../../../src/learning/reader/book-reader-screen.tsx", import.meta.url),
    "utf8",
  );
  const style = source.slice(
    source.indexOf("immersive: {"),
    source.indexOf("panel:", source.indexOf("immersive: {")),
  );
  expect(style).toContain('alignSelf: "flex-end"');
  expect(style).not.toContain('position: "absolute"');
  expect(source).toContain('accessibilityLabel="显示阅读工具"');
});
