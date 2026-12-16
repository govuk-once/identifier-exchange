import { describe, expect, test } from 'vitest';
import { schemaCreates, schemaStatements } from './schema-testing.js';

describe('identifier_attributes schema', () => {
  test('the initial migration creates exactly what identifier_attributes.sql defines', async () => {
    expect(await schemaCreates('identifier_attributes')).toEqual(
      schemaStatements('identifier_attributes.sql'),
    );
  });
});
