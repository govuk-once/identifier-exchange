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
// Changes linked_identifiers.service_id and linked_service_id from UUID to
// TEXT, so services can use identifiers that are not UUIDs. idx_id stays a
// UUID: anchor rows still hold a minted UUID in linked_service_id.
//
// DSQL has no ALTER COLUMN ... TYPE, so the table is rebuilt: a copy with the
// new column types is created, the rows are copied across in batches (DSQL
// caps the rows one transaction may write), the old table is dropped and the
// copy renamed into its place, then the indexes and grants are recreated. Row
// ids are kept, so identifier_attributes.linked_identifier_id still matches.
//
// Stop writes while it runs: a row written to the old table after its batch
// is copied is lost when the table is dropped. It is not backwards
// compatible: queries that cast these columns' parameters to uuid fail
// against TEXT columns until they are redeployed.
//
// down() rebuilds with UUID columns again, and fails on a value that is not a
// UUID (nothing is dropped before every row has been copied).
//
// The reference schema is src/db/schema/linked_identifiers.sql; keep the two
// in step (linked-identifiers.schema.test.ts checks).

export const REBUILD_TABLE_NAME = 'linked_identifiers_rebuild';

const table = sql.identifier(LINKED_IDENTIFIERS);
const rebuild = sql.identifier(REBUILD_TABLE_NAME);

/** Rows copied per statement, well under DSQL's per-transaction row limit. */
export const COPY_BATCH_SIZE = 1000;

/** Created by 20261126141927_create_linked_identifiers, with columns renamed by 20261130160956. */
const INDEXES = [
  {
    name: 'idx_linked_identifiers_anchor',
    create: sql`CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_anchor
    ON ${table} (service, service_id)
    WHERE linked_service = 'idx'`,
  },
  {
    name: 'idx_linked_identifiers_unique_link',
    create: sql`CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_unique_link
    ON ${table} (
      service,
      service_id,
      linked_service,
      linked_service_id,
      COALESCE(scope, ''),
      COALESCE(scope_id, '')
    )`,
  },
  {
    name: 'idx_linked_identifiers_idx_id',
    create: sql`CREATE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_idx_id
    ON ${table} (idx_id)
    WHERE idx_id IS NOT NULL`,
  },
] as const;

/** Database roles created by 20261112101658_grant_user_permissions. */
const GRANTS = [
  { role: 'readwrite_role', privileges: sql.raw('SELECT, INSERT, UPDATE, DELETE') },
  { role: 'readonly_role', privileges: sql.raw('SELECT') },
] as const;

type IdType = 'TEXT' | 'UUID';

/** service_id's data_type ('uuid', 'text'), or undefined if the table is missing. */
const serviceIdType = async (db: MigrationDb, tableName: string) => {
  const { rows } = await db.execute(sql`SELECT data_type FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = ${tableName}
      AND column_name = 'service_id'`);
  return rows[0]?.['data_type'] as string | undefined;
};

const tableExists = async (db: MigrationDb, tableName: string) =>
  (await serviceIdType(db, tableName)) !== undefined;

/** Copies the rows not yet copied, a batch at a time, casting the service ids. */
const copyRows = async (db: MigrationDb, idType: IdType) => {
  const cast = sql.raw(idType);
  for (;;) {
    const { rows } = await db.execute(sql`INSERT INTO ${rebuild} (
      id, service, service_id, linked_service, linked_service_id, scope, scope_id, idx_id, created_at
    )
    SELECT
      li.id, li.service, li.service_id::${cast}, li.linked_service, li.linked_service_id::${cast},
      li.scope, li.scope_id, li.idx_id, li.created_at
    FROM ${table} li
    WHERE NOT EXISTS (SELECT 1 FROM ${rebuild} r WHERE r.id = li.id)
    LIMIT ${sql.raw(String(COPY_BATCH_SIZE))}
    RETURNING id`);
    if (rows.length < COPY_BATCH_SIZE) {
      return;
    }
  }
};

/**
 * Rebuilds linked_identifiers with service ids of idType. Each step can be
 * re-run after a failure: the table's state says which steps are done.
 */
const rebuildTable = async (db: MigrationDb, idType: IdType) => {
  const type = sql.raw(idType);

  // Old table still in place: build the copy, then drop the old table.
  const current = await serviceIdType(db, LINKED_IDENTIFIERS);
  if (current !== undefined && current !== idType.toLowerCase()) {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS ${rebuild} (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service TEXT NOT NULL,
    service_id ${type} NOT NULL,
    linked_service TEXT NOT NULL,
    linked_service_id ${type} NOT NULL,
    scope TEXT,
    scope_id TEXT,
    idx_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
    await copyRows(db, idType);
    for (const { name } of INDEXES.toReversed()) {
      await db.execute(sql`DROP INDEX IF EXISTS ${sql.identifier(name)}`);
    }
    await db.execute(sql`DROP TABLE IF EXISTS ${table}`);
  } else if (current !== undefined) {
    // Already the wanted type: a copy left here is from an abandoned rebuild
    // the other way (e.g. a down() that hit a non-UUID value), and the table
    // itself still holds every row.
    await db.execute(sql`DROP TABLE IF EXISTS ${rebuild}`);
  }

  // Old table gone: move the copy into its place.
  if (await tableExists(db, REBUILD_TABLE_NAME)) {
    await db.execute(sql`ALTER TABLE ${rebuild} RENAME TO ${table}`);
  }

  for (const { create } of INDEXES) {
    await db.execute(create);
  }
  for (const { role, privileges } of GRANTS) {
    await db.execute(sql`GRANT ${privileges} ON ${table} TO ${sql.identifier(role)}`);
  }
};

export async function up(db: MigrationDb): Promise<void> {
  await rebuildTable(db, 'TEXT');
}

export async function down(db: MigrationDb): Promise<void> {
  await rebuildTable(db, 'UUID');
}
