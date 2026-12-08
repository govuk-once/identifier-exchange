import { describe, expect, test } from 'vitest';
import { FakeDb } from '../migrator/testing.js';
import { down, up } from './20261208171500_restore_delete_role_grants.js';

describe('20261208171500_restore_delete_role_grants', () => {
  test('up() gives delete_role back SELECT, DELETE and takes DELETE from readwrite_role', async () => {
    const fake = new FakeDb();
    await up(fake);

    expect(fake.migrationStatements).toEqual([
      'GRANT SELECT, DELETE ON "linked_identifiers" TO "delete_role"',
      'REVOKE DELETE ON "linked_identifiers" FROM "readwrite_role"',
    ]);
  });

  test('down() returns to the grants the table rebuild left', async () => {
    const fake = new FakeDb();
    await down(fake);

    expect(fake.migrationStatements).toEqual([
      'GRANT DELETE ON "linked_identifiers" TO "readwrite_role"',
      'REVOKE SELECT, DELETE ON "linked_identifiers" FROM "delete_role"',
    ]);
  });
});
