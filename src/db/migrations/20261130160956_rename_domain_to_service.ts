import { sql } from 'drizzle-orm';
import type { MigrationDb } from '../migrator/types.js';
import { TABLE_NAME as LINKED_IDENTIFIERS } from './20261126141927_create_linked_identifiers.js';

// DSQL rules for migrations:
// - One statement per db.execute(): each runs in its own transaction, and
//   DSQL allows only one DDL statement per transaction.
// - Make every statement idempotent (IF NOT EXISTS / IF EXISTS). A failure
//   part-way leaves earlier statements applied, and the next run starts the
//   migration again from the top.
// - Create indexes with CREATE INDEX ASYNC; the executor waits for the job.
// - down() must undo up(), in reverse order.
// - DDL cannot take bind parameters: use sql.identifier() for names.
// - Identity columns and sequences need an explicit CACHE of 1 or >= 65536.
//
// Renames the linked_identifiers domain columns to service. A rename keeps the
// data, privileges and indexes (including the anchor index's predicate), so
// nothing is rebuilt. It is not backwards compatible: functions deployed with
// the old column names fail until they are redeployed.

const table = sql.identifier(LINKED_IDENTIFIERS);

export const COLUMN_RENAMES = [
  { from: 'domain', to: 'service' },
  { from: 'domain_id', to: 'service_id' },
  { from: 'linked_domain', to: 'linked_service' },
  { from: 'linked_domain_id', to: 'linked_service_id' },
] as const;

/** RENAME COLUMN has no IF EXISTS for the column, so check first. */
const columnExists = async (db: MigrationDb, column: string) => {
  const { rows } = await db.execute(sql`SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = ${LINKED_IDENTIFIERS}
      AND column_name = ${column}`);
  return rows.length > 0;
};

/** Skips a column already renamed; fails if neither name exists. */
const renameColumn = async (db: MigrationDb, from: string, to: string) => {
  if (await columnExists(db, to)) {
    return;
  }
  await db.execute(
    sql`ALTER TABLE ${table} RENAME COLUMN ${sql.identifier(from)} TO ${sql.identifier(to)}`,
  );
};

export async function up(db: MigrationDb): Promise<void> {
  for (const { from, to } of COLUMN_RENAMES) {
    await renameColumn(db, from, to);
  }
}

export async function down(db: MigrationDb): Promise<void> {
  for (const { from, to } of COLUMN_RENAMES.toReversed()) {
    await renameColumn(db, to, from);
  }
}
