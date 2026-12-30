import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { requirePdfReader } from "mira-book-reader";
import { readEpub } from "./epub";
import {
  clampFraction,
  defaultReaderSettings,
  normalizeReaderSettings,
  reflowPdf,
  type ReaderPage,
  type ReaderSettings,
} from "./book-domain";

export type Book = {
  id: string;
  title: string;
  author: string;
  format: "epub" | "pdf";
  pageCount: number;
  page: number;
  fraction: number;
  activeMs: number;
  updatedAt: number;
};
type PickedFile = { name: string; uri: string; size?: number };
let dbPromise: Promise<SQLiteDatabase> | null = null;
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}
async function database() {
  if (!dbPromise)
    dbPromise = openDatabaseAsync("mira-books-v1.db")
      .then(async (db) => {
        await db.execAsync(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, format TEXT NOT NULL,
  pageCount INTEGER NOT NULL CHECK(pageCount>0), page INTEGER NOT NULL DEFAULT 0,
  fraction REAL NOT NULL DEFAULT 0, activeMs INTEGER NOT NULL DEFAULT 0, updatedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS book_pages (
  bookId TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, page INTEGER NOT NULL,
  content TEXT NOT NULL, PRIMARY KEY(bookId,page)
);
CREATE TABLE IF NOT EXISTS reading_days (
  day TEXT PRIMARY KEY, activeMs INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS book_marks (bookId TEXT NOT NULL, page INTEGER NOT NULL, fraction REAL NOT NULL, PRIMARY KEY(bookId,page));
CREATE TABLE IF NOT EXISTS reader_settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
`);
        return db;
      })
      .catch((e) => {
        dbPromise = null;
        throw e;
      });
  return dbPromise;
}
function directory(id?: string) {
  if (id !== undefined && !/^[a-f0-9-]{36}$/u.test(id)) throw new Error("无效书籍标识。");
  return id
    ? new Directory(Paths.document, "mira-books", id)
    : new Directory(Paths.document, "mira-books");
}
function sourceFile(book: Pick<Book, "id" | "format">) {
  return new File(directory(book.id), "source." + book.format);
}
export function readerImageUri(id: string, name: string): string {
  if (!/^image-\d+\.(png|jpe?g|gif|webp)$/iu.test(name)) throw new Error("图片地址无效。");
  return new File(directory(id), name).uri;
}
export async function listBooks(): Promise<Book[]> {
  await queue;
  return (await database()).getAllAsync<Book>("SELECT * FROM books ORDER BY updatedAt DESC");
}
export async function todayReadingMs(day: string): Promise<number> {
  await queue;
  const row = await (
    await database()
  ).getFirstAsync<{ activeMs: number }>("SELECT activeMs FROM reading_days WHERE day=?", day);
  return row?.activeMs ?? 0;
}
export async function allReadingMs(): Promise<number> {
  await queue;
  const row = await (
    await database()
  ).getFirstAsync<{ activeMs: number }>(
    "SELECT COALESCE(SUM(activeMs),0) AS activeMs FROM reading_days",
  );
  return row?.activeMs ?? 0;
}
export async function loadReaderSettings(): Promise<ReaderSettings> {
  await queue;
  const row = await (
    await database()
  ).getFirstAsync<{ value: string }>("SELECT value FROM reader_settings WHERE id=1");
  if (!row) return defaultReaderSettings;
  try {
    return normalizeReaderSettings(JSON.parse(row.value) as Partial<ReaderSettings>);
  } catch {
    return defaultReaderSettings;
  }
}
export async function saveReaderSettings(settings: ReaderSettings): Promise<void> {
  return serial(async () => {
    await (
      await database()
    ).runAsync(
      "INSERT OR REPLACE INTO reader_settings(id,value) VALUES(1,?)",
      JSON.stringify(normalizeReaderSettings(settings)),
    );
  });
}
export async function importBook(asset: PickedFile): Promise<Book> {
  const ext = asset.name.split(".").at(-1)?.toLowerCase();
  if (ext !== "epub" && ext !== "pdf") throw new Error("请选择 PDF 或 EPUB 文件。");
  const source = new File(asset.uri);
  const max = (ext === "epub" ? 80 : 250) * 1024 * 1024;
  if (!source.exists || source.size <= 0 || source.size > max)
    throw new Error("文件不存在、为空或超过导入大小限制。");
  const id = Crypto.randomUUID();
  const folder = directory(id);
  directory().create({ idempotent: true, intermediates: true });
  folder.create({ intermediates: true, idempotent: false });
  const file = sourceFile({ id, format: ext });
  try {
    await source.copy(file);
    if (!file.exists || file.size !== source.size) throw new Error("电子书副本校验失败。");
    let title = asset.name.replace(/\.[^.]+$/u, "");
    let author = "";
    let pageCount: number;
    let pages: ReaderPage[] = [];
    if (ext === "epub") {
      const book = readEpub(await file.bytes(), title);
      title = book.title;
      author = book.author;
      pages = book.pages;
      pageCount = pages.length;
      for (const [name, bytes] of book.images) new File(folder, name).write(bytes);
    } else {
      pageCount = await requirePdfReader().pageCount(file.uri);
    }
    if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 25000)
      throw new Error("书籍页数无效或过大。");
    const book: Book = {
      id,
      title,
      author,
      format: ext,
      pageCount,
      page: 0,
      fraction: 0,
      activeMs: 0,
      updatedAt: Date.now(),
    };
    await serial(async () => {
      const db = await database();
      await db.withExclusiveTransactionAsync(async (tx) => {
        await tx.runAsync(
          "INSERT INTO books VALUES(?,?,?,?,?,?,?,?,?)",
          book.id,
          book.title,
          book.author,
          book.format,
          book.pageCount,
          book.page,
          book.fraction,
          book.activeMs,
          book.updatedAt,
        );
        for (let page = 0; page < pages.length; page++)
          await tx.runAsync(
            "INSERT INTO book_pages VALUES(?,?,?)",
            id,
            page,
            JSON.stringify(pages[page]),
          );
      });
    });
    return book;
  } catch (e) {
    // A failed import never publishes a partially imported book.
    if (folder.exists) folder.delete();
    throw e;
  }
}
const extracting = new Map<string, Promise<ReaderPage>>();
let nativeReadQueue: Promise<unknown> = Promise.resolve();
export async function readBookPage(
  book: Book,
  page: number,
  language: ReaderSettings["ocrLanguage"],
  force = false,
): Promise<ReaderPage> {
  if (!Number.isSafeInteger(page) || page < 0 || page >= book.pageCount)
    throw new Error("页码超出范围。");
  const db = await database();
  if (!force || book.format === "epub") {
    const row = await db.getFirstAsync<{ content: string }>(
      "SELECT content FROM book_pages WHERE bookId=? AND page=?",
      book.id,
      page,
    );
    if (row) return JSON.parse(row.content) as ReaderPage;
  }
  if (book.format !== "pdf") throw new Error("章节缓存损坏，请重新导入原 EPUB。");
  const key = book.id + ":" + page + ":" + language + ":" + force;
  const existing = extracting.get(key);
  if (existing) return existing;
  const task = nativeReadQueue.then(async () => {
    const result = await requirePdfReader().readPage(sourceFile(book).uri, page, language, force);
    const record: ReaderPage = {
      title: "原 PDF · 第 " + (page + 1) + " 页",
      blocks: reflowPdf(result.text),
      source: result.source,
    };
    // Empty OCR results remain retryable, and can never replace a successful cache.
    if (record.blocks.length)
      await serial(async () => {
        await db.runAsync(
          "INSERT OR REPLACE INTO book_pages(bookId,page,content) VALUES(?,?,?)",
          book.id,
          page,
          JSON.stringify(record),
        );
      });
    return record;
  });
  nativeReadQueue = task.catch(() => undefined);
  extracting.set(key, task);
  try {
    return await task;
  } finally {
    extracting.delete(key);
  }
}
export async function saveBookPosition(
  bookId: string,
  page: number,
  fraction: number,
): Promise<void> {
  await serial(async () => {
    await (
      await database()
    ).runAsync(
      "UPDATE books SET page=?, fraction=?, updatedAt=? WHERE id=? AND ?>=0 AND ?<pageCount",
      page,
      clampFraction(fraction),
      Date.now(),
      bookId,
      page,
      page,
    );
  });
}
export async function addReadingTime(bookId: string, day: string, delta: number): Promise<void> {
  if (
    !Number.isSafeInteger(delta) ||
    delta <= 0 ||
    delta > 15000 ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(day)
  )
    return;
  await serial(async () => {
    const db = await database();
    await db.withExclusiveTransactionAsync(async (tx) => {
      const changed = await tx.runAsync(
        "UPDATE books SET activeMs=activeMs+? WHERE id=?",
        delta,
        bookId,
      );
      if (changed.changes)
        await tx.runAsync(
          "INSERT INTO reading_days(day,activeMs) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET activeMs=activeMs+excluded.activeMs",
          day,
          delta,
        );
    });
  });
}
export async function removeBook(book: Book): Promise<void> {
  if (Array.from(extracting.keys()).some((k) => k.startsWith(book.id + ":")))
    throw new Error("此书仍在识别，请等待识别结束。");
  await serial(async () => {
    const db = await database();
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync("DELETE FROM book_pages WHERE bookId=?", book.id);
      await tx.runAsync("DELETE FROM book_marks WHERE bookId=?", book.id);
      await tx.runAsync("DELETE FROM books WHERE id=?", book.id);
    });
    const folder = directory(book.id);
    if (folder.exists) folder.delete();
  });
}

export type BookMark = Readonly<{ page: number; fraction: number }>;
export async function bookMarks(bookId: string): Promise<BookMark[]> {
  return (await database()).getAllAsync<BookMark>(
    "SELECT page,fraction FROM book_marks WHERE bookId=? ORDER BY page",
    bookId,
  );
}
export async function toggleBookMark(
  bookId: string,
  page: number,
  fraction: number,
  marked: boolean,
): Promise<void> {
  await serial(async () => {
    const db = await database();
    if (marked) await db.runAsync("DELETE FROM book_marks WHERE bookId=? AND page=?", bookId, page);
    else
      await db.runAsync(
        "INSERT OR REPLACE INTO book_marks VALUES(?,?,?)",
        bookId,
        page,
        clampFraction(fraction),
      );
  });
}

export type ReaderChapter = Readonly<{ page: number; title: string }>;
export async function bookChapters(book: Book): Promise<ReaderChapter[]> {
  if (book.format !== "epub") return [];
  return (await database()).getAllAsync<ReaderChapter>(
    `
    WITH section_titles AS (
      SELECT page, json_extract(content,'$.title') AS title FROM book_pages WHERE bookId=?
    ), sections AS (
      SELECT page,title,LAG(title) OVER(ORDER BY page) AS previous FROM section_titles
    )
    SELECT page,title FROM sections WHERE previous IS NULL OR title<>previous ORDER BY page
  `,
    book.id,
  );
}
