import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from './seed.mjs';
import { SCHEMA } from './schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'kitchenmrp.db');

/**
 * Open (or create) the SQLite database, enable strict foreign keys,
 * apply the schema and seed demo data when the database is empty.
 */
export function openDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const batchColumns = db.prepare('PRAGMA table_info(Import_Batches)').all().map((c) => c.name);
  if (!batchColumns.includes('row_snapshots_json')) {
    db.exec('ALTER TABLE Import_Batches ADD COLUMN row_snapshots_json TEXT');
  }

  const row = db.prepare('SELECT COUNT(*) AS count FROM Raw_Materials').get();
  if (Number(row.count) === 0) {
    seedDatabase(db);
  }
  return db;
}
