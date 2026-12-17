import { describe, expect, test, vi } from 'vitest';
import {
  DELETE_ATTRIBUTES_SQL,
  DELETE_LINK_SQL,
  deleteExpiredIdentifier,
} from './delete-expired-identifiers.query.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('DELETE_LINK_SQL', () => {
  test('is idempotent: guards with ttl IS NOT NULL AND ttl < now()', () => {
    const sql = DELETE_LINK_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('ttl IS NOT NULL AND ttl < now()');
  });

  test('targets a specific row by id', () => {
    const sql = DELETE_LINK_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('id = $1::uuid');
  });
});

describe('DELETE_ATTRIBUTES_SQL', () => {
  test('deletes by linked_identifier_id', () => {
    const sql = DELETE_ATTRIBUTES_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('linked_identifier_id = $1::uuid');
  });
});

describe('deleteExpiredIdentifier', () => {
  test('deletes attributes before the link row', async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql: sql.trim(), params: params ?? [] });
      return { rows: [] };
    });

    await deleteExpiredIdentifier({ query }, ID);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.sql).toBe(DELETE_ATTRIBUTES_SQL.trim());
    expect(calls[1]?.sql).toBe(DELETE_LINK_SQL.trim());
  });

  test('passes the id to both queries', async () => {
    const query = vi.fn(async () => ({ rows: [] }));

    await deleteExpiredIdentifier({ query }, ID);

    expect(query).toHaveBeenNthCalledWith(1, DELETE_ATTRIBUTES_SQL, [ID]);
    expect(query).toHaveBeenNthCalledWith(2, DELETE_LINK_SQL, [ID]);
  });
});
