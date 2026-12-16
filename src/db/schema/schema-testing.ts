import { readFileSync } from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { migrations } from '../migrations/index.js';
import { FakeDb, MIGRATOR_ENV } from '../migrator/migrator-testing.js';

/** A statement with layout and identifier quoting removed, for comparison. */
export const normalise = (statement: string): string =>
  statement
    .replace(/"/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim();

/** The statements in a schema file in this directory, comments removed, normalised. */
export const schemaStatements = (file: string): string[] =>
  readFileSync(path.join(import.meta.dirname, file), 'utf8')
    .replace(/--.*$/gm, '')
    .split(';')
    .map(normalise)
    .filter(Boolean);

/** The CREATE statements the migrations run for one table and its indexes, normalised. */
export const schemaCreates = async (table: string): Promise<string[]> => {
  for (const [name, value] of Object.entries(MIGRATOR_ENV)) vi.stubEnv(name, value);
  try {
    const db = new FakeDb();
    for (const migration of migrations) {
      await migration.up(db);
    }
    const onTable = new RegExp(`\\b(?:ON|TABLE IF NOT EXISTS) ${table}\\b`);
    return db.migrationStatements
      .filter((s) => s.startsWith('CREATE') && !s.startsWith('CREATE ROLE'))
      .map(normalise)
      .filter((s) => onTable.test(s));
  } finally {
    vi.unstubAllEnvs();
  }
};
