import { sql } from 'drizzle-orm';
import type { MigrationDb } from '../migrator/types.js';
import { TABLE_NAME as LINKED_IDENTIFIERS } from './20261126141927_create_linked_identifiers.js';
import { ROLE_NAME as DELETE_ROLE } from './20261126154805_add_delete_role.js';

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
// 20261203171249_change_service_ids_to_text rebuilt linked_identifiers and
// re-granted only readwrite_role and readonly_role. The dropped table took
// delete_role's SELECT, DELETE with it, so unlinkIdentifier (which connects as
// delete_role) failed, and readwrite_role got back the DELETE that
// 20261126154805_add_delete_role had taken away. This puts both back as
// add_delete_role left them. GRANT and REVOKE are idempotent, so a re-run is
// safe.

const table = sql.identifier(LINKED_IDENTIFIERS);
const deleteRole = sql.identifier(DELETE_ROLE);
const readWriteRole = sql.identifier('readwrite_role');

export async function up(db: MigrationDb): Promise<void> {
  // Grant before revoking, so deletes always have a role that can run them.
  await db.execute(sql`GRANT SELECT, DELETE ON ${table} TO ${deleteRole}`);
  await db.execute(sql`REVOKE DELETE ON ${table} FROM ${readWriteRole}`);
}

export async function down(db: MigrationDb): Promise<void> {
  await db.execute(sql`GRANT DELETE ON ${table} TO ${readWriteRole}`);
  await db.execute(sql`REVOKE SELECT, DELETE ON ${table} FROM ${deleteRole}`);
}
