import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { FEEDBACK_AREAS, type FeedbackArea, type SpeakingMode } from "./speaking-practice";

const DATABASE_NAME = "mira-speaking-notebook-v1.db";
export const NOTE_LIMIT = 280;
export const NOTEBOOK_AREAS = [...FEEDBACK_AREAS, "pronunciation", "self"] as const;
export type NotebookArea = FeedbackArea | "pronunciation" | "self";

export type MistakeNote = Readonly<{
  id: string;
  createdAt: string;
  mode: SpeakingMode;
  topic: string;
  area: NotebookArea;
  observation: string;
  nextTry: string;
}>;

let open: Promise<SQLiteDatabase> | null = null;

async function database(): Promise<SQLiteDatabase> {
  if (!open) {
    open = openDatabaseAsync(DATABASE_NAME)
      .then(async (db) => {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS speaking_mistakes (
            id TEXT PRIMARY KEY NOT NULL,
            created_at TEXT NOT NULL,
            mode TEXT NOT NULL,
            topic TEXT NOT NULL,
            area TEXT NOT NULL,
            observation TEXT NOT NULL,
            next_try TEXT NOT NULL
          )
        `);
        return db;
      })
      .catch((error: unknown) => {
        open = null;
        throw error;
      });
  }
  return open;
}

export async function readMistakeNotebook(): Promise<readonly MistakeNote[]> {
  const db = await database();
  return db.getAllAsync<MistakeNote>(`
    SELECT id, created_at AS createdAt, mode, topic, area, observation, next_try AS nextTry
    FROM speaking_mistakes
    ORDER BY created_at DESC, id DESC
  `);
}

export async function saveMistakeNote(note: MistakeNote): Promise<void> {
  const observation = note.observation.trim();
  const nextTry = note.nextTry.trim();
  if (
    !observation ||
    !nextTry ||
    observation.length > NOTE_LIMIT ||
    nextTry.length > NOTE_LIMIT ||
    !NOTEBOOK_AREAS.includes(note.area)
  ) {
    throw new Error("请写下一个观察和一项下次想做的改进。");
  }
  const db = await database();
  await db.runAsync(
    `INSERT INTO speaking_mistakes (id, created_at, mode, topic, area, observation, next_try)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    note.id,
    note.createdAt,
    note.mode,
    note.topic,
    note.area,
    observation,
    nextTry,
  );
}

export async function removeMistakeNote(id: string): Promise<void> {
  const db = await database();
  await db.runAsync("DELETE FROM speaking_mistakes WHERE id = ?", id);
}
