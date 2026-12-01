import { sql } from 'drizzle-orm';
import { TABLE_NAME as LINKED_IDENTIFIERS } from './20261126141927_create_linked_identifiers.js';
import { ROLE_NAME as DELETE_ROLE } from './20261126154805_add_delete_role.js';
import type { MigrationDb } from '../migrator/types.js';

const table = sql.identifier(LINKED_IDENTIFIERS);
const deletRole = sql.identifier(DELETE_ROLE);

export async function up(db: MigrationDb): Promise<void> {
  await db.execute(sql`GRANT UPDATE ON ${table} TO ${deletRole}`);
}

export async function down(db: MigrationDb): Promise<void> {
  await db.execute(sql`REVOKE UPDATE ON ${table} TO ${deletRole}`);
}
