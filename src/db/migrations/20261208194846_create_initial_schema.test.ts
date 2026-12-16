import { beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeDb, MIGRATOR_ENV } from '../migrator/migrator-testing.js';
import { down, up } from './20261208194846_create_initial_schema.js';

const ROLES = [
  ['readwrite_role', MIGRATOR_ENV.READ_WRITE_ROLE_ARN],
  ['readonly_role', MIGRATOR_ENV.READ_ONLY_ROLE_ARN],
  ['delete_role', MIGRATOR_ENV.DELETE_ROLE_ARN],
] as const;
const TABLES = ['linked_identifiers', 'identifier_attributes'] as const;

/** A FakeDb in which the roles do or don't already exist. */
const db = (rolesExist: boolean) =>
  new FakeDb((sql) => (rolesExist && sql.includes('pg_roles') ? [{ '?column?': 1 }] : []));

const changes = (fake: FakeDb) => fake.migrationStatements.filter((s) => !s.includes('pg_roles'));
const starting = (fake: FakeDb, prefix: string) =>
  changes(fake).filter((s) => s.startsWith(prefix));

describe('20261208194846_create_initial_schema', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(MIGRATOR_ENV)) vi.stubEnv(name, value);
    return () => vi.unstubAllEnvs();
  });

  test('up() creates each role and maps its IAM role onto it, before any table', async () => {
    const fake = db(false);
    await up(fake);

    expect(changes(fake).slice(0, 6)).toEqual(
      ROLES.flatMap(([role, arn]) => [
        `CREATE ROLE "${role}" WITH LOGIN`,
        `AWS IAM GRANT "${role}" TO '${arn}'`,
      ]),
    );
  });

  test('up() re-run does not create the roles again', async () => {
    const fake = db(true);
    await up(fake);

    expect(starting(fake, 'CREATE ROLE')).toEqual([]);
    expect(starting(fake, 'AWS IAM GRANT')).toHaveLength(3);
  });

  test('up() creates the tables with TEXT service ids', async () => {
    const fake = db(false);
    await up(fake);
    const [linked] = starting(fake, 'CREATE TABLE IF NOT EXISTS "linked_identifiers"');

    expect(linked).toContain('service_id TEXT NOT NULL');
    expect(linked).toContain('linked_service_id TEXT NOT NULL');
    expect(linked).toContain('idx_id UUID');
    expect(linked).toContain('ttl TIMESTAMPTZ');
    expect(starting(fake, 'CREATE TABLE')).toHaveLength(2);
    expect(changes(fake).filter((s) => s.includes(' INDEX ASYNC IF NOT EXISTS '))).toHaveLength(5);
  });

  test('only delete_role can DELETE; readwrite_role can SELECT, INSERT, UPDATE', async () => {
    const fake = db(false);
    await up(fake);

    expect(starting(fake, 'GRANT')).toEqual(
      TABLES.flatMap((table) => [
        `GRANT SELECT, INSERT, UPDATE ON "${table}" TO "readwrite_role"`,
        `GRANT SELECT ON "${table}" TO "readonly_role"`,
        `GRANT SELECT, DELETE ON "${table}" TO "delete_role"`,
      ]),
    );
  });

  test('down() drops the indexes and tables, then the roles, in reverse', async () => {
    const fake = db(true);
    await down(fake);

    expect(changes(fake)).toEqual([
      'DROP INDEX IF EXISTS "idx_identifier_attributes_linked_identifier_id"',
      'DROP INDEX IF EXISTS "idx_identifier_attributes_linked_id_name"',
      'DROP TABLE IF EXISTS "identifier_attributes"',
      'DROP INDEX IF EXISTS "idx_linked_identifiers_idx_id"',
      'DROP INDEX IF EXISTS "idx_linked_identifiers_unique_link"',
      'DROP INDEX IF EXISTS "idx_linked_identifiers_anchor"',
      'DROP TABLE IF EXISTS "linked_identifiers"',
      ...ROLES.toReversed().flatMap(([role, arn]) => [
        `AWS IAM REVOKE "${role}" FROM '${arn}'`,
        `DROP ROLE IF EXISTS "${role}"`,
      ]),
    ]);
  });

  test('down() skips roles that are already gone', async () => {
    const fake = db(false);
    await down(fake);

    expect(starting(fake, 'AWS IAM REVOKE')).toEqual([]);
    expect(starting(fake, 'DROP ROLE')).toEqual([]);
  });

  test('against the local emulator, roles and grants are made without IAM mapping', async () => {
    for (const name of Object.keys(MIGRATOR_ENV)) vi.stubEnv(name, '');
    vi.stubEnv('DSQL_LOCAL_ENDPOINT', 'sam-dsql-emulator');

    const fake = db(false);
    await up(fake);
    expect(starting(fake, 'CREATE ROLE')).toHaveLength(3);
    expect(starting(fake, 'GRANT')).toHaveLength(6);
    expect(starting(fake, 'AWS IAM')).toEqual([]);

    const dropped = db(true);
    await down(dropped);
    expect(starting(dropped, 'DROP ROLE')).toHaveLength(3);
    expect(starting(dropped, 'AWS IAM')).toEqual([]);
  });

  test.each(Object.keys(MIGRATOR_ENV))(
    'fails before changing anything if %s is missing',
    async (envVar) => {
      vi.stubEnv(envVar, '');
      const fake = db(false);

      await expect(up(fake)).rejects.toThrow(envVar);
      expect(fake.statements).toEqual([]);
    },
  );
});
