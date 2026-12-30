import { describe, expect, test } from "vitest";

import { createExpoVaultStorage } from "../../../src/workspace/expo-vault-storage";

function createFileSystem() {
  const calls: string[] = [];
  const values = new Map<string, string>();
  const directories = new Set(["file:///private"]);
  return {
    calls,
    values,
    api: {
      documentDirectory: "file:///private/",
      async getInfoAsync(uri: string) {
        return { exists: values.has(uri), isDirectory: false };
      },
      async readAsStringAsync(uri: string) {
        const value = values.get(uri);
        if (value === undefined) throw new Error("missing");
        return value;
      },
      async writeAsStringAsync(uri: string, contents: string) {
        const parent = uri.slice(0, uri.lastIndexOf("/"));
        if (!directories.has(parent)) throw new Error("missing parent directory");
        calls.push(`write:${uri}`);
        values.set(uri, contents);
      },
      async makeDirectoryAsync(uri: string) {
        calls.push(`mkdir:${uri}`);
        directories.add(uri);
      },
      async moveAsync({ from, to }: { from: string; to: string }) {
        const value = values.get(from);
        if (value === undefined) throw new Error("missing");
        values.delete(from);
        values.set(to, value);
      },
      async deleteAsync(uri: string) {
        values.delete(uri);
      },
    },
  };
}

describe("Expo vault storage", () => {
  test("stores files only below the app-private vault root", async () => {
    const fileSystem = createFileSystem();
    const storage = createExpoVaultStorage(fileSystem.api);

    await storage.write("documents/folder/note.md", "body");

    expect(fileSystem.values.get("file:///private/vmark-mobile/documents/folder/note.md")).toBe(
      "body",
    );
    expect(fileSystem.calls).toContain("mkdir:file:///private/vmark-mobile/documents/folder");
  });

  test("returns null for a missing file and makes remove idempotent", async () => {
    const storage = createExpoVaultStorage(createFileSystem().api);

    expect(await storage.read("documents/missing.md")).toBeNull();
    await expect(storage.remove("documents/missing.md")).resolves.toBeUndefined();
  });

  test("creates the private vault root before writing top-level metadata", async () => {
    const fileSystem = createFileSystem();
    const storage = createExpoVaultStorage(fileSystem.api);

    await storage.write("catalog.json", "{}");

    expect(fileSystem.calls).toEqual([
      "mkdir:file:///private/vmark-mobile",
      "write:file:///private/vmark-mobile/catalog.json",
    ]);
  });

  test.each(["../outside", "/absolute", "C:/drive", "folder\\note"])(
    "rejects unsafe internal path %s",
    async (path) => {
      const storage = createExpoVaultStorage(createFileSystem().api);

      await expect(storage.write(path, "unsafe")).rejects.toThrow("Unsafe vault path");
    },
  );
});

describe("durable managed-vault mutations", () => {
  test("native atomic write and move never fall back to a truncating write or delete", async () => {
    const fs = createFileSystem();
    const calls: unknown[] = [];
    const storage = createExpoVaultStorage(fs.api, {
      async write(uri: string, value: string) {
        calls.push(["write", uri, value]);
      },
      async move(from: string, to: string) {
        calls.push(["move", from, to]);
      },
    });
    for (const name of ["catalog.json", "documents/a b.md", "documents/中文.md"]) {
      await storage.write(name, "value");
      await storage.move(name, name + ".bak");
    }
    expect(calls).toHaveLength(6);
    expect(calls[0]).toEqual(["write", "file:///private/vmark-mobile/catalog.json", "value"]);
    expect(calls[1]).toEqual([
      "move",
      "file:///private/vmark-mobile/catalog.json",
      "file:///private/vmark-mobile/catalog.json.bak",
    ]);
    expect(fs.calls).toEqual([]);
  });

  test("a failed atomic operation rejects rather than truncating old data", async () => {
    const fs = createFileSystem();
    fs.values.set("file:///private/vmark-mobile/catalog.json", "old");
    const reject = async () => {
      throw new Error("simulated fsync failure");
    };
    const storage = createExpoVaultStorage(fs.api, { write: reject, move: reject });
    await expect(storage.write("catalog.json", "new")).rejects.toThrow("simulated fsync failure");
    await expect(storage.move("documents/tmp", "catalog.json")).rejects.toThrow(
      "simulated fsync failure",
    );
    expect(await storage.read("catalog.json")).toBe("old");
    expect(fs.calls).toEqual([]);
    await expect(storage.write("../outside", "unsafe")).rejects.toThrow("Unsafe vault path");
  });
});
