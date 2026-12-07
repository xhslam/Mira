import { describe, expect, it } from "vitest";
import type { DocumentId } from "../../../src/domain/identifiers";
import { createPrivateVaultRepository } from "../../../src/workspace/private-vault-repository";
import type { VaultStorage } from "../../../src/workspace/vault-storage";

const path = "note.md";
const sibling = "keep.md";
const id = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, "0")}` as DocumentId;
type Files = Map<string, string>;
type Cut = { step: number; side: "before" | "after" };
const hash = (s: string) => `hash:${s}`;

function disk(files: Files, cut?: Cut) {
  const images: Files[] = [];
  let step = 0;
  function mutate(effect: () => void) {
    const n = ++step;
    if (cut?.step === n && cut.side === "before") throw new Error("simulated I/O failure");
    effect();
    images.push(new Map(files));
    if (cut?.step === n && cut.side === "after") throw new Error("lost acknowledgement");
  }
  const storage: VaultStorage = {
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      return files.get(p) ?? null;
    },
    async write(p, s) {
      mutate(() => {
        files.set(p, s);
      });
    },
    async remove(p) {
      mutate(() => {
        files.delete(p);
      });
    },
    async move(a, b) {
      mutate(() => {
        const value = files.get(a);
        if (value === undefined) throw new Error("missing source");
        files.set(b, value);
        files.delete(a);
      });
    },
  };
  return { storage, images };
}

function open(storage: VaultStorage) {
  let seq = 0;
  return createPrivateVaultRepository({
    storage,
    createId: () => id(++seq),
    hashMarkdown: async (s) => hash(s),
  });
}

async function initial() {
  const files: Files = new Map();
  const repo = open(disk(files).storage);
  expect((await repo.create({ path, markdown: "old" })).ok).toBe(true);
  expect((await repo.create({ path: sibling, markdown: "sibling" })).ok).toBe(true);
  return files;
}

type Action = "save" | "remove" | "rename";
function act(op: Action, storage: VaultStorage) {
  const repo = open(storage);
  if (op === "save")
    return repo.writeVerified({ path, expectedBaseHash: hash("old"), markdown: "new" });
  if (op === "remove") return repo.remove(path);
  return repo.rename({ from: path, to: "renamed.md" });
}

// Independent oracle: the durable catalog chooses the visible version; reopening may recover
// physical copies but may not delete unrelated documents or disagree with the committed hash.
async function checkImage(files: Files, op: Action) {
  const entries = JSON.parse(files.get("catalog.json")!).entries as {
    documentId: string;
    path: string;
    contentHash: string;
  }[];
  expect(entries.filter((e) => e.documentId === id(2))).toEqual([
    { documentId: id(2), path: sibling, contentHash: hash("sibling") },
  ]);
  const target = entries.filter((e) => e.documentId === id(1));
  expect(target.length).toBeLessThanOrEqual(1);
  if (op !== "remove") expect(target).toHaveLength(1);
  for (const row of target) {
    expect(op === "rename" ? [path, "renamed.md"] : [path]).toContain(row.path);
    expect(op === "save" ? [hash("old"), hash("new")] : [hash("old")]).toContain(row.contentHash);
  }
  const repo = open(disk(new Map(files)).storage);
  const listed = await repo.list();
  if (!listed.ok) throw new Error(`Cataloged note is not readable: ${JSON.stringify(entries)}`);
  expect(
    listed.value.map((d) => ({
      path: d.path,
      documentId: d.documentId,
      contentHash: hash(d.markdown),
    })),
  ).toEqual([...entries].sort((a, b) => a.path.localeCompare(b.path)));
  for (const d of listed.value) expect(await repo.read(d.path)).toEqual({ ok: true, value: d });
}

describe("managed vault durable catalog invariants", () => {
  it.each(["save", "remove", "rename"] as const)(
    "%s survives every single storage-mutation boundary",
    async (op) => {
      const start = await initial();
      const model = disk(new Map(start));
      expect((await act(op, model.storage)).ok).toBe(true);
      // A process kill excludes the original promise's catch/finally. Reopen every persistent prefix.
      for (const image of [start, ...model.images]) await checkImage(image, op);
      // A rejected mutation can fail before touching disk OR after becoming durable.
      for (let step = 1; step <= model.images.length; step++)
        for (const side of ["before", "after"] as const) {
          const files = new Map(start);
          const result = await act(op, disk(files, { step, side }).storage);
          await checkImage(files, op);
          if (result.ok) {
            const entry = (
              JSON.parse(files.get("catalog.json")!).entries as {
                documentId: string;
                path: string;
                contentHash: string;
              }[]
            ).find((e) => e.documentId === id(1));
            if (op === "remove") expect(entry).toBeUndefined();
            if (op === "save") expect(entry?.contentHash).toBe(hash("new"));
            if (op === "rename") expect(entry?.path).toBe("renamed.md");
          }
        }
    },
  );

  it.each(["backup", "pending"] as const)(
    "does not consume a user's note named like a legacy %s slot",
    async (suffix) => {
      const files: Files = new Map();
      const repo = open(disk(files).storage);
      expect((await repo.create({ path, markdown: "old" })).ok).toBe(true);
      const other = `${path}.${suffix}-${id(1)}`;
      expect((await repo.create({ path: other, markdown: "mine" })).ok).toBe(true);
      expect(
        (await repo.writeVerified({ path, markdown: "new", expectedBaseHash: hash("old") })).ok,
      ).toBe(true);
      expect(await repo.read(other)).toMatchObject({ ok: true, value: { markdown: "mine" } });
    },
  );

  it("does not overwrite an uncataloged destination or a case alias reported by the filesystem", async () => {
    const files = await initial();
    const base = disk(files).storage;
    await base.write("documents/destination.md", "uncataloged");
    const repo = open({
      ...base,
      async exists(p) {
        return p === "documents/NOTE.md" || base.exists(p);
      },
    });
    for (const to of ["destination.md", "NOTE.md"]) {
      expect(await repo.rename({ from: path, to })).toMatchObject({
        ok: false,
        error: { code: "ALREADY_EXISTS" },
      });
      expect(await repo.create({ path: to, markdown: "other" })).toMatchObject({
        ok: false,
        error: { code: "ALREADY_EXISTS" },
      });
    }
    expect(await repo.read(path)).toMatchObject({ ok: true, value: { markdown: "old" } });
    expect(await base.read("documents/destination.md")).toBe("uncataloged");
  });

  it("a verified out-of-band base can be recovered across a subsequent interrupted save", async () => {
    const files = await initial();
    files.set("documents/note.md", "external");
    const model = disk(files);
    const result = await open(model.storage).writeVerified({
      path,
      expectedBaseHash: hash("external"),
      markdown: "new",
    });
    expect(result.ok).toBe(true);
    for (const image of model.images) {
      const reopened = await open(disk(new Map(image)).storage).read(path);
      if (!reopened.ok) throw new Error("Lost verified external base");
      expect(["external", "new"]).toContain(reopened.value.markdown);
    }
  });

  it.each(["read", "list"] as const)(
    "a pending %s finishes before a writer can start recovery",
    async (action) => {
      const base = disk(await initial()).storage;
      let signal!: () => void, unlock!: () => void;
      const entered = new Promise<void>((resolve) => {
        signal = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      let pause = true,
        catalogReads = 0;
      const repo = open({
        ...base,
        async read(p) {
          if (p === "catalog.json") catalogReads++;
          if (p === "documents/note.md" && pause) {
            pause = false;
            signal();
            await gate;
          }
          return base.read(p);
        },
      });
      const reading = action === "read" ? repo.read(path) : repo.list();
      await entered;
      const writing = repo.writeVerified({ path, expectedBaseHash: hash("old"), markdown: "next" });
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(catalogReads).toBe(1);
      } finally {
        unlock();
        await reading;
        await writing;
      }
      expect(await repo.read(path)).toMatchObject({ ok: true, value: { markdown: "next" } });
    },
  );
});
