import { describe, expect, test } from 'vitest';
import { schemaCreates, schemaStatements } from './schema-testing.js';

describe('linked_identifiers schema', () => {
  test('the initial migration creates exactly what linked_identifiers.sql defines', async () => {
    expect(await schemaCreates('linked_identifiers')).toEqual(
      schemaStatements('linked_identifiers.sql'),
    );
  });
});
