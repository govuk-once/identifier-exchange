import { sql } from 'drizzle-orm';
import { mappedRoleArnLiteral, roleExists } from '../migrator/roles.js';
import type { MigrationDb } from '../migrator/types.js';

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
// The baseline schema: the database roles, linked_identifiers and
// identifier_attributes, and what each role may do to them. It replaces the
// migrations before it, so a database that ran those has to be recreated.
//
// The reference schemas are src/db/schema/linked_identifiers.sql and
// identifier_attributes.sql; keep them in step (the *.schema.test.ts files
// check).

export const LINKED_IDENTIFIERS = 'linked_identifiers';
export const IDENTIFIER_ATTRIBUTES = 'identifier_attributes';

export const READ_WRITE_ROLE = 'readwrite_role';
export const READ_ONLY_ROLE = 'readonly_role';
/** The only role that can DELETE, so the unlink route is the only way to remove rows. */
export const DELETE_ROLE = 'delete_role';

/**
 * Database roles; DataMigratorStack maps its IAM roles onto these. Postgres
 * needs SELECT for a DELETE with a WHERE clause, so delete_role has it too.
 */
const ROLES = [
  { name: READ_WRITE_ROLE, arnEnvVar: 'READ_WRITE_ROLE_ARN', privileges: 'SELECT, INSERT, UPDATE' },
  { name: READ_ONLY_ROLE, arnEnvVar: 'READ_ONLY_ROLE_ARN', privileges: 'SELECT' },
  { name: DELETE_ROLE, arnEnvVar: 'DELETE_ROLE_ARN', privileges: 'SELECT, DELETE' },
] as const;

const linkedIdentifiers = sql.identifier(LINKED_IDENTIFIERS);
const identifierAttributes = sql.identifier(IDENTIFIER_ATTRIBUTES);

/**
 * Each table with its indexes, in the order created. service_id and
 * linked_service_id are TEXT: services' identifiers need not be UUIDs. idx_id
 * is a UUID the API mints, held in an anchor row's linked_service_id.
 *
 * identifier_attributes.linked_identifier_id refers to linked_identifiers.id,
 * but DSQL has no foreign key constraints, so there is no REFERENCES clause.
 */
const TABLES = [
  {
    name: LINKED_IDENTIFIERS,
    create: sql`CREATE TABLE IF NOT EXISTS ${linkedIdentifiers} (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service TEXT NOT NULL,
    service_id TEXT NOT NULL,
    linked_service TEXT NOT NULL,
    linked_service_id TEXT NOT NULL,
    scope TEXT,
    scope_id TEXT,
    idx_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ttl TIMESTAMPTZ
  )`,
    indexes: [
      {
        name: 'idx_linked_identifiers_anchor',
        create: sql`CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_anchor
    ON ${linkedIdentifiers} (service, service_id)
    WHERE linked_service = 'idx'`,
      },
      {
        name: 'idx_linked_identifiers_unique_link',
        create: sql`CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_unique_link
    ON ${linkedIdentifiers} (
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
    ON ${linkedIdentifiers} (idx_id)
    WHERE idx_id IS NOT NULL`,
      },
    ],
  },
  {
    name: IDENTIFIER_ATTRIBUTES,
    create: sql`CREATE TABLE IF NOT EXISTS ${identifierAttributes} (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    linked_identifier_id UUID NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    data_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
    indexes: [
      {
        name: 'idx_identifier_attributes_linked_id_name',
        create: sql`CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_identifier_attributes_linked_id_name
    ON ${identifierAttributes} (linked_identifier_id, name)`,
      },
      {
        name: 'idx_identifier_attributes_linked_identifier_id',
        create: sql`CREATE INDEX ASYNC IF NOT EXISTS idx_identifier_attributes_linked_identifier_id
    ON ${identifierAttributes} (linked_identifier_id)`,
      },
    ],
  },
] as const;

export async function up(db: MigrationDb): Promise<void> {
  // Read every ARN before changing anything, so a missing variable fails fast.
  const roles = ROLES.map((role) => ({ ...role, arn: mappedRoleArnLiteral(role.arnEnvVar) }));

  for (const { name, arn } of roles) {
    const role = sql.identifier(name);
    if (!(await roleExists(db, name))) {
      await db.execute(sql`CREATE ROLE ${role} WITH LOGIN`);
    }
    if (arn) await db.execute(sql`AWS IAM GRANT ${role} TO ${arn}`);
  }

  for (const { name, create, indexes } of TABLES) {
    await db.execute(create);
    for (const index of indexes) {
      await db.execute(index.create);
    }
    // GRANT is idempotent, so a re-run is safe.
    for (const { name: role, privileges } of ROLES) {
      await db.execute(
        sql`GRANT ${sql.raw(privileges)} ON ${sql.identifier(name)} TO ${sql.identifier(role)}`,
      );
    }
  }
}

export async function down(db: MigrationDb): Promise<void> {
  const roles = ROLES.map((role) => ({ ...role, arn: mappedRoleArnLiteral(role.arnEnvVar) }));

  // Dropping a table also drops its privileges, so there is nothing to REVOKE
  // (and REVOKE would fail on a re-run once the table is gone).
  for (const { name, indexes } of TABLES.toReversed()) {
    for (const index of indexes.toReversed()) {
      await db.execute(sql`DROP INDEX IF EXISTS ${sql.identifier(index.name)}`);
    }
    await db.execute(sql`DROP TABLE IF EXISTS ${sql.identifier(name)}`);
  }

  for (const { name, arn } of roles.toReversed()) {
    if (!(await roleExists(db, name))) {
      continue;
    }
    const role = sql.identifier(name);
    if (arn) await db.execute(sql`AWS IAM REVOKE ${role} FROM ${arn}`);
    await db.execute(sql`DROP ROLE IF EXISTS ${role}`);
  }
}
