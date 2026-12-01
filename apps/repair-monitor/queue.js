import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export function lockMonitor(directory) {
  const database = new DatabaseSync(join(directory, 'supervisor.sqlite'));
  try { database.exec('BEGIN EXCLUSIVE'); }
  catch (error) {
    database.close();
    throw new Error('Another monitor already owns this state directory', { cause: error });
  }
  return () => database.close();
}

export function openQueue(directory) {
  const database = new DatabaseSync(join(directory, 'queue.sqlite'));
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      submission TEXT UNIQUE NOT NULL,
      active_case TEXT UNIQUE,
      case_id TEXT NOT NULL,
      baseline_pin TEXT NOT NULL,
      status TEXT NOT NULL,
      run_id TEXT,
      deadline INTEGER,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      retry_reason TEXT,
      error TEXT,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_dispatch ON jobs(status, created);
  `);
  const get = id => database.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  function transaction(work) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const value = work();
      database.exec('COMMIT');
      return value;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    get,
    list: () => database.prepare('SELECT * FROM jobs ORDER BY updated DESC LIMIT 100').all(),
    recover: () => database.prepare("UPDATE jobs SET status = 'queued' WHERE status = 'running'").run(),
    close: () => database.close(),
    submit(caseId, submission, baselinePin) {
      return transaction(() => {
        const existing = database.prepare('SELECT * FROM jobs WHERE submission = ?').get(submission);
        if (existing) return { job: existing, conflict: existing.case_id !== caseId };
        const active = database.prepare('SELECT * FROM jobs WHERE active_case = ?').get(caseId);
        if (active) return { job: active, conflict: true };
        const now = Date.now();
        const id = randomUUID();
        database.prepare(`INSERT INTO jobs (id, submission, active_case, case_id, baseline_pin, status, created, updated)
          VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`).run(id, submission, caseId, caseId, baselinePin, now, now);
        return { job: get(id), created: true };
      });
    },
    claim(budget) {
      const now = Date.now();
      return database.prepare(`UPDATE jobs SET status = 'running', deadline = COALESCE(deadline, ?), updated = ?
        WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY created, id LIMIT 1) RETURNING *`)
        .get(now + budget, now);
    },
    bind(id, runId) {
      database.prepare('UPDATE jobs SET run_id = COALESCE(run_id, ?), updated = ? WHERE id = ?').run(runId, Date.now(), id);
    },
    finish(id, status, error = null) {
      const active = ['review_ready', 'cancelled', 'completed'].includes(status) ? null : get(id).case_id;
      database.prepare(`UPDATE jobs SET status = ?, error = ?, updated = ?, active_case = ?, retry_reason = NULL,
        cancel_requested = CASE WHEN ? = 'queued' THEN cancel_requested ELSE 0 END WHERE id = ?`)
        .run(status, error, Date.now(), active, status, id);
    },
    retry(id, reason) {
      return database.prepare(`UPDATE jobs SET status = 'queued', retry_reason = ?, deadline = NULL, error = NULL, updated = ?
        WHERE id = ? AND status = 'blocked'`).run(reason, Date.now(), id).changes === 1;
    },
    cancel(id) {
      return database.prepare(`UPDATE jobs SET cancel_requested = 1,
        status = CASE WHEN status = 'blocked' THEN 'queued' ELSE status END, updated = ?
        WHERE id = ? AND status IN ('queued', 'running', 'blocked')`).run(Date.now(), id).changes === 1;
    }
  };
}
