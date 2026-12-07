import { z } from "zod";

import { parseDocumentId, type DocumentId } from "../domain/identifiers";
import { failure, type Result, success } from "../domain/result";
import type { VaultStorage } from "./vault-storage";
import {
  type RemovedWorkspaceDocument,
  type WorkspaceDocumentSnapshot,
  type WorkspaceRepository,
  type WorkspaceRepositoryError,
  type WorkspaceRepositoryErrorCode,
} from "./workspace-repository";
import { parseWorkspacePath, type WorkspacePath } from "./workspace-path";

const CATALOG_PATH = "catalog.json";
const DOCUMENTS_PREFIX = "documents";
const RECOVERY_PREFIX = "recovery";
const CATALOG_VERSION = 1 as const;

const catalogSchema = z
  .object({
    version: z.literal(CATALOG_VERSION),
    entries: z.array(
      z
        .object({
          documentId: z.string(),
          path: z.string(),
          contentHash: z.string().min(1),
        })
        .strict(),
    ),
  })
  .strict();

type CatalogEntry = Readonly<{
  documentId: DocumentId;
  path: WorkspacePath;
  contentHash: string;
}>;

type Catalog = Readonly<{
  version: typeof CATALOG_VERSION;
  entries: readonly CatalogEntry[];
}>;

export type PrivateVaultRepositoryOptions = Readonly<{
  storage: VaultStorage;
  createId: () => DocumentId;
  hashMarkdown: (markdown: string) => Promise<string>;
}>;

function repositoryFailure(
  code: WorkspaceRepositoryErrorCode,
  path: string,
): Result<never, WorkspaceRepositoryError> {
  return failure(Object.freeze({ code, path }));
}

function validatePath(path: string): Result<WorkspacePath, WorkspaceRepositoryError> {
  const parsed = parseWorkspacePath(path);
  return parsed.ok ? parsed : repositoryFailure("INVALID_PATH", path);
}

function documentStoragePath(path: WorkspacePath): string {
  return `${DOCUMENTS_PREFIX}/${path}`;
}

function recoveryStoragePath(documentId: DocumentId): string {
  return `${RECOVERY_PREFIX}/${documentId}.md`;
}

function snapshot(
  entry: CatalogEntry,
  markdown: string,
  contentHash: string,
): WorkspaceDocumentSnapshot {
  return Object.freeze({
    documentId: entry.documentId,
    path: entry.path,
    markdown,
    contentHash,
  });
}

function freezeCatalog(entries: readonly CatalogEntry[]): Catalog {
  return Object.freeze({
    version: CATALOG_VERSION,
    entries: Object.freeze(entries.map((entry) => Object.freeze({ ...entry }))),
  });
}

function parseCatalog(contents: string | null): Catalog {
  if (contents === null) {
    return freezeCatalog([]);
  }

  const parsed = catalogSchema.safeParse(JSON.parse(contents) as unknown);
  if (!parsed.success) {
    throw new Error("Invalid private-vault catalog");
  }

  const entries = parsed.data.entries.map((entry) => {
    const documentId = parseDocumentId(entry.documentId);
    const path = parseWorkspacePath(entry.path);
    if (!documentId.ok || !path.ok) {
      throw new Error("Invalid private-vault catalog entry");
    }
    return Object.freeze({
      documentId: documentId.value,
      path: path.value,
      contentHash: entry.contentHash,
    });
  });
  const documentIds = new Set<DocumentId>();
  const paths = new Set<WorkspacePath>();
  return freezeCatalog(
    entries.filter((entry) => {
      if (documentIds.has(entry.documentId) || paths.has(entry.path)) return false;
      documentIds.add(entry.documentId);
      paths.add(entry.path);
      return true;
    }),
  );
}

export function createPrivateVaultRepository(
  options: PrivateVaultRepositoryOptions,
): WorkspaceRepository {
  let operationTail: Promise<void> = Promise.resolve();

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationTail.then(operation, operation);
    operationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function loadCatalog(): Promise<Catalog> {
    return parseCatalog(await options.storage.read(CATALOG_PATH));
  }

  async function saveCatalog(catalog: Catalog): Promise<void> {
    await options.storage.write(CATALOG_PATH, JSON.stringify(catalog));
  }

  async function hashMarkdown(markdown: string): Promise<string> {
    const hash = await options.hashMarkdown(markdown);
    if (hash.length === 0) {
      throw new Error("Empty content hash");
    }
    return hash;
  }

  // Never use user document paths for transaction files. The legacy backup location is
  // consulted only to recover an interrupted older save, and never if it is a cataloged note.
  function slot(kind: "backup" | "pending", entry: CatalogEntry): string {
    return `transactions/document.${kind}-${entry.documentId}`;
  }

  async function readEntry(
    entry: CatalogEntry,
    catalog: Catalog,
  ): Promise<WorkspaceDocumentSnapshot> {
    const target = documentStoragePath(entry.path);
    const markdown = await options.storage.read(target);
    const currentHash = markdown === null ? null : await hashMarkdown(markdown);
    let backup = slot("backup", entry);
    let hasBackup = await options.storage.exists(backup);
    if (!hasBackup && currentHash !== entry.contentHash) {
      const legacy = `${entry.path}.backup-${entry.documentId}`;
      if (!catalog.entries.some((row) => row.path.toLowerCase() === legacy.toLowerCase())) {
        backup = `${DOCUMENTS_PREFIX}/${legacy}`;
        hasBackup = await options.storage.exists(backup);
      }
    }
    if (hasBackup && currentHash !== entry.contentHash) {
      const saved = await options.storage.read(backup);
      if (saved === null || (await hashMarkdown(saved)) !== entry.contentHash) {
        throw new Error("Interrupted replace cannot be reconciled");
      }
      await options.storage.move(backup, target);
      const restored = await options.storage.read(target);
      if (restored !== saved) throw new Error("Recovery readback failed");
      return snapshot(entry, restored, entry.contentHash);
    }
    if (markdown === null || currentHash === null) throw new Error("Catalog document is missing");
    // Stale-slot cleanup is not a condition for reading already verified primary bytes.
    if (hasBackup) await options.storage.remove(backup).catch(() => undefined);
    return snapshot(entry, markdown, currentHash);
  }

  function updatedHash(catalog: Catalog, entry: CatalogEntry, contentHash: string): Catalog {
    return freezeCatalog(
      catalog.entries.map((row) => (row === entry ? { ...entry, contentHash } : row)),
    );
  }

  const repository: WorkspaceRepository = {
    capabilities: Object.freeze({ atomicReplace: false, persistedExternalGrants: false }),

    async list() {
      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          // A failed sibling must not release the queue while another sibling is still repairing.
          const rows = await Promise.allSettled(
            [...catalog.entries]
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((entry) => readEntry(entry, catalog)),
          );
          return success(
            Object.freeze(
              rows.map((row) => {
                if (row.status === "rejected") throw row.reason;
                return row.value;
              }),
            ),
          );
        } catch {
          return repositoryFailure("IO_FAILURE", CATALOG_PATH);
        }
      });
    },

    async read(path) {
      const validatedPath = validatePath(path);
      if (!validatedPath.ok) return validatedPath;
      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          const entry = catalog.entries.find((item) => item.path === validatedPath.value);
          return entry
            ? success(await readEntry(entry, catalog))
            : repositoryFailure("NOT_FOUND", path);
        } catch {
          return repositoryFailure("IO_FAILURE", path);
        }
      });
    },

    async create(request) {
      const validatedPath = validatePath(request.path);
      if (!validatedPath.ok) return validatedPath;

      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          if (
            catalog.entries.some((entry) => entry.path === validatedPath.value) ||
            (await options.storage.exists(documentStoragePath(validatedPath.value)))
          ) {
            return repositoryFailure("ALREADY_EXISTS", request.path);
          }

          const parsedId = parseDocumentId(options.createId());
          if (
            !parsedId.ok ||
            catalog.entries.some((entry) => entry.documentId === parsedId.value)
          ) {
            return repositoryFailure("ID_GENERATION_FAILED", request.path);
          }

          const contentHash = await hashMarkdown(request.markdown);
          const entry: CatalogEntry = Object.freeze({
            documentId: parsedId.value,
            path: validatedPath.value,
            contentHash,
          });
          const pendingPath = slot("pending", entry);
          const recoveryPath = recoveryStoragePath(entry.documentId);

          await options.storage.write(recoveryPath, request.markdown);
          await options.storage.write(pendingPath, request.markdown);
          const pending = await options.storage.read(pendingPath);
          if (pending === null || (await hashMarkdown(pending)) !== contentHash) {
            return repositoryFailure("HASH_FAILED", request.path);
          }

          await options.storage.move(pendingPath, documentStoragePath(entry.path));
          const nextCatalog = freezeCatalog([...catalog.entries, entry]);
          await saveCatalog(nextCatalog);
          const written = await readEntry(entry, nextCatalog);
          if (written.contentHash !== contentHash) {
            return repositoryFailure("HASH_FAILED", request.path);
          }
          await options.storage.remove(recoveryPath);
          return success(written);
        } catch {
          return repositoryFailure("IO_FAILURE", request.path);
        }
      });
    },

    async writeVerified(request) {
      const validatedPath = validatePath(request.path);
      if (!validatedPath.ok) return validatedPath;

      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          const entry = catalog.entries.find((item) => item.path === validatedPath.value);
          if (!entry) return repositoryFailure("NOT_FOUND", request.path);

          const current = await readEntry(entry, catalog);
          if (current.contentHash !== request.expectedBaseHash) {
            return repositoryFailure("EXTERNAL_MODIFICATION", request.path);
          }

          const contentHash = await hashMarkdown(request.markdown);
          const targetPath = documentStoragePath(entry.path);
          const pendingPath = slot("pending", entry);
          const backupPath = slot("backup", entry);
          const recoveryPath = recoveryStoragePath(entry.documentId);

          await options.storage.write(recoveryPath, request.markdown);
          await options.storage.write(pendingPath, request.markdown);
          const pending = await options.storage.read(pendingPath);
          if (pending === null || (await hashMarkdown(pending)) !== contentHash) {
            return repositoryFailure("HASH_FAILED", request.path);
          }

          // Before moving externally edited bytes, register their independently verified hash
          // so that a process killed before the next commit can restore those exact bytes.
          if (entry.contentHash !== current.contentHash) {
            await saveCatalog(updatedHash(catalog, entry, current.contentHash));
          }
          await options.storage.move(targetPath, backupPath);
          await options.storage.move(pendingPath, targetPath);
          const verifiedMarkdown = await options.storage.read(targetPath);
          if (verifiedMarkdown === null || (await hashMarkdown(verifiedMarkdown)) !== contentHash) {
            throw new Error("Read-back verification failed");
          }

          const updatedEntry: CatalogEntry = Object.freeze({ ...entry, contentHash });
          await saveCatalog(updatedHash(catalog, entry, contentHash));
          await options.storage.remove(backupPath);
          await options.storage.remove(recoveryPath);
          return success(snapshot(updatedEntry, verifiedMarkdown, contentHash));
        } catch {
          // The catalog write may have taken effect even if it rejected. Do not restore the
          // old bytes blindly. The next read reconciles the slots with the durable catalog.
          return repositoryFailure("IO_FAILURE", request.path);
        }
      });
    },

    async rename(request) {
      const from = validatePath(request.from);
      if (!from.ok) return from;
      const to = validatePath(request.to);
      if (!to.ok) return to;

      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          const entry = catalog.entries.find((item) => item.path === from.value);
          if (!entry) return repositoryFailure("NOT_FOUND", request.from);
          if (from.value === to.value) return success(await readEntry(entry, catalog));
          if (
            catalog.entries.some((item) => item.path === to.value) ||
            (await options.storage.exists(documentStoragePath(to.value)))
          ) {
            return repositoryFailure("ALREADY_EXISTS", request.to);
          }

          const sourcePath = documentStoragePath(from.value);
          const targetPath = documentStoragePath(to.value);
          const renamed: CatalogEntry = Object.freeze({ ...entry, path: to.value });
          const original = await readEntry(entry, catalog);
          if (original.contentHash !== entry.contentHash)
            return repositoryFailure("EXTERNAL_MODIFICATION", request.from);
          const next = freezeCatalog(catalog.entries.map((row) => (row === entry ? renamed : row)));
          // A rename must not remove the only file named by the old durable catalog.
          try {
            await options.storage.write(targetPath, original.markdown);
            const text = await options.storage.read(targetPath);
            if (text === null || (await hashMarkdown(text)) !== entry.contentHash)
              throw new Error("Rename readback failed");
            await saveCatalog(next);
            await options.storage.remove(sourcePath);
            return success(snapshot(renamed, text, entry.contentHash));
          } catch {
            const currentCatalog = await loadCatalog();
            const current = currentCatalog.entries.find(
              (row) => row.documentId === entry.documentId,
            );
            if (current?.path === to.value) {
              const verified = await readEntry(current, currentCatalog);
              if (verified.contentHash !== entry.contentHash)
                return repositoryFailure("IO_FAILURE", request.to);
              await options.storage.remove(sourcePath);
              return success(verified);
            }
            if (current?.path === from.value) await options.storage.remove(targetPath);
            return repositoryFailure("IO_FAILURE", request.from);
          }
        } catch {
          return repositoryFailure("IO_FAILURE", request.from);
        }
      });
    },

    async remove(path) {
      const validatedPath = validatePath(path);
      if (!validatedPath.ok) return validatedPath;

      return serialize(async () => {
        try {
          const catalog = await loadCatalog();
          const entry = catalog.entries.find((item) => item.path === validatedPath.value);
          if (!entry) return repositoryFailure("NOT_FOUND", path);

          const current = await readEntry(entry, catalog);
          if (entry.contentHash !== current.contentHash) {
            await saveCatalog(updatedHash(catalog, entry, current.contentHash));
          }
          // The old catalog can still restore the document from this private slot.
          const backup = slot("backup", entry);
          await options.storage.move(documentStoragePath(entry.path), backup);
          await saveCatalog(
            freezeCatalog(catalog.entries.filter((item) => item.documentId !== entry.documentId)),
          );
          await options.storage.remove(backup);
          const removed: RemovedWorkspaceDocument = Object.freeze({
            documentId: entry.documentId,
            path: entry.path,
          });
          return success(removed);
        } catch {
          return repositoryFailure("IO_FAILURE", path);
        }
      });
    },
  };

  return Object.freeze(repository);
}
