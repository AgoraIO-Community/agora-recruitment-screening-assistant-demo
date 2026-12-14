import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

export const SYNTHETIC_CANDIDATES = [
  {
    candidateId: 'cand-synthetic-avery',
    displayLabel: 'Avery (synthetic)',
  },
  {
    candidateId: 'cand-synthetic-morgan',
    displayLabel: 'Morgan (synthetic)',
  },
] as const;

export const CONSENT_NOTICE_TEXT =
  'Sandbox screening notice: Participation is optional. Responses are collected solely for human recruiter review with zero automated suitability scoring, zero protected-characteristic inference, and zero automated hiring decisions. You can skip any question, edit answers before submitting, or decline/withdraw consent at any time to immediately purge any unsent draft responses.';

const dbCache = new Map<string, DatabaseSync>();

export function getSandboxDbPath(): string {
  const configured = process.env.SCENARIO_DB_PATH?.trim();
  if (configured === ':memory:') {
    return ':memory:';
  }
  return path.resolve(
    configured || path.join(process.cwd(), '.scenario-data', '08-recruitment-screening.sqlite'),
  );
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS requisitions (
      job_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      question_version TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      notice_text TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candidates (
      candidate_id TEXT PRIMARY KEY,
      display_label TEXT NOT NULL,
      job_id TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 1,
      consent_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (consent_status IN ('pending', 'granted', 'declined', 'withdrawn')),
      consent_updated_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES requisitions(job_id)
    );

    CREATE TABLE IF NOT EXISTS interview_drafts (
      draft_id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      question_version TEXT NOT NULL,
      draft_revision INTEGER NOT NULL DEFAULT 1,
      last_confirmed_packet_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (candidate_id, job_id),
      FOREIGN KEY (candidate_id) REFERENCES candidates(candidate_id) ON DELETE CASCADE,
      FOREIGN KEY (job_id) REFERENCES requisitions(job_id)
    );

    CREATE TABLE IF NOT EXISTS draft_responses (
      candidate_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      draft_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('answered', 'skipped')),
      response_text TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (draft_id, question_id),
      FOREIGN KEY (draft_id) REFERENCES interview_drafts(draft_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS recruiter_packets (
      packet_id TEXT PRIMARY KEY,
      confirmation_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      synthetic_candidate_label TEXT NOT NULL,
      job_id TEXT NOT NULL,
      question_version TEXT NOT NULL,
      draft_id TEXT NOT NULL,
      approved_revision INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'pending_human_review'
        CHECK (review_status = 'pending_human_review'),
      submitted_at TEXT NOT NULL,
      UNIQUE (candidate_id, confirmation_id),
      UNIQUE (draft_id, confirmation_id),
      FOREIGN KEY (candidate_id) REFERENCES candidates(candidate_id)
    );
  `);

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO requisitions (job_id, title, question_version, time_zone, notice_text, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(job_id) DO UPDATE SET
         title = excluded.title,
         question_version = excluded.question_version,
         time_zone = excluded.time_zone,
         notice_text = excluded.notice_text`,
    ).run(
      SCENARIO_KNOWLEDGE.jobId,
      SCENARIO_KNOWLEDGE.title,
      SCENARIO_KNOWLEDGE.version,
      SCENARIO_KNOWLEDGE.timeZone,
      CONSENT_NOTICE_TEXT,
      now,
    );

    const insertCandidate = db.prepare(
      `INSERT OR IGNORE INTO candidates (
        candidate_id, display_label, job_id, is_synthetic, consent_status, consent_updated_at, updated_at
      ) VALUES (?, ?, ?, 1, 'pending', NULL, ?)`,
    );

    for (const candidate of SYNTHETIC_CANDIDATES) {
      insertCandidate.run(
        candidate.candidateId,
        candidate.displayLabel,
        SCENARIO_KNOWLEDGE.jobId,
        now,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already aborted.
    }
    throw error;
  }
}

export function getSandboxDb(): DatabaseSync {
  const dbPath = getSandboxDbPath();
  if (dbPath !== ':memory:' && dbCache.has(dbPath) && !fs.existsSync(dbPath)) {
    const stale = dbCache.get(dbPath);
    dbCache.delete(dbPath);
    try {
      stale?.close();
    } catch {
      // Ignore close failure on deleted file.
    }
  }

  const cached = dbCache.get(dbPath);
  if (cached) {
    return cached;
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  initializeSchema(db);
  dbCache.set(dbPath, db);
  return db;
}

export function withImmediateTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getSandboxDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already aborted.
    }
    throw error;
  }
}

export function closeAllSandboxDbs(): void {
  for (const [key, db] of dbCache.entries()) {
    try {
      db.close();
    } catch {
      // Ignore close errors during cleanup.
    }
    dbCache.delete(key);
  }
}
