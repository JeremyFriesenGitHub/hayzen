import type { DatabaseSync } from "node:sqlite";

export const CURRENT_SCHEMA_VERSION = 2;

/**
 * Low-RAM, durable SQLite pragmas inspired by t3code's Sqlite.ts:
 * - WAL mode for concurrent reads/writes
 * - 4 MiB page cache cap + mmap_size=0 so SQLite never bloats Electron RSS
 * - INCREMENTAL auto_vacuum enabled on fresh databases
 */
export function configureSqliteDatabase(db: DatabaseSync): void {
  const existing = db
    .prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table'")
    .get() as { count: number } | undefined;

  if ((existing?.count ?? 0) === 0) {
    db.exec("PRAGMA auto_vacuum = INCREMENTAL;");
  }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -4000;
    PRAGMA temp_store = MEMORY;
    PRAGMA mmap_size = 0;
  `);
}

export function migrateSqliteDatabase(db: DatabaseSync): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  const version = row?.user_version ?? 0;

  if (version < 1) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS courses (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assessments (
        id TEXT PRIMARY KEY,
        course_id TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assessments_course ON assessments (course_id);

      CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY,
        course_id TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meetings_course ON meetings (course_id);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        done INTEGER NOT NULL DEFAULT 0,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        course_id TEXT,
        content_hash TEXT,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sources_course ON sources (course_id);

      CREATE TABLE IF NOT EXISTS changes (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_changes_status ON changes (status, created_at DESC);

      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY,
        change_id TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_receipts_change ON receipts (change_id, applied_at DESC);

      CREATE TABLE IF NOT EXISTS connections (
        provider TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        lane_key TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_lane ON outbox (lane_key, status, created_at);

      CREATE TABLE IF NOT EXISTS chat_threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages (thread_id, created_at);

      PRAGMA user_version = 1;
      COMMIT;
    `);
  }

  if (version < 2) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS exams (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exams_date ON exams (date ASC);

      CREATE TABLE IF NOT EXISTS transcript (
        id TEXT PRIMARY KEY,
        term_code TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_transcript_term ON transcript (term_code DESC);

      CREATE TABLE IF NOT EXISTS holds (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );

      PRAGMA user_version = 2;
      COMMIT;
    `);
  }
}
