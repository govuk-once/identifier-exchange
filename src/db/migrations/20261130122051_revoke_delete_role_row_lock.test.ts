import { describe, expect, test } from 'vitest';
import { FakeDb } from '../migrator/testing.js';
import { down, up } from './20261130122051_revoke_delete_role_row_lock.js';

describe('20261130122051_revoke_delete_role_row_lock', () => {
  test('up() takes UPDATE on linked_identifiers back from delete_role', async () => {
    const fake = new FakeDb();
    await up(fake);

    expect(fake.migrationStatements).toEqual([
      'REVOKE UPDATE ON "linked_identifiers" FROM "delete_role"',
    ]);
  });

  test('down() restores the privilege', async () => {
    const fake = new FakeDb();
    await down(fake);

    expect(fake.migrationStatements).toEqual([
      'GRANT UPDATE ON "linked_identifiers" TO "delete_role"',
    ]);
  });
});
