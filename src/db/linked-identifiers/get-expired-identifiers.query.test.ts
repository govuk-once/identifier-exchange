import { describe, expect, test, vi } from 'vitest';
import {
  GET_EXPIRED_IDENTIFIERS_SQL,
  NIL_UUID,
  PAGE_SIZE,
  getExpiredIdentifierPage,
} from './get-expired-identifiers.query.js';

const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('GET_EXPIRED_IDENTIFIERS_SQL', () => {
  test('targets only rows with a non-null ttl in the past', () => {
    const sql = GET_EXPIRED_IDENTIFIERS_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('ttl IS NOT NULL AND ttl < now()');
  });

  test('uses a cursor on id for stable pagination', () => {
    const sql = GET_EXPIRED_IDENTIFIERS_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('id > $1::uuid');
    expect(sql).toContain('ORDER BY id');
    expect(sql).toContain('LIMIT $2');
  });
});

describe('getExpiredIdentifierPage', () => {
  test('passes cursor and pageSize to the query', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const cursor = uuid(1);

    await getExpiredIdentifierPage({ query }, cursor, 50);

    expect(query).toHaveBeenCalledWith(GET_EXPIRED_IDENTIFIERS_SQL, [cursor, 50]);
  });

  test('uses NIL_UUID and PAGE_SIZE as defaults', async () => {
    const query = vi.fn(async () => ({ rows: [] }));

    await getExpiredIdentifierPage({ query });

    expect(query).toHaveBeenCalledWith(GET_EXPIRED_IDENTIFIERS_SQL, [NIL_UUID, PAGE_SIZE]);
  });

  test('returns ids and null nextCursor when fewer than pageSize rows come back', async () => {
    const ids = [uuid(1), uuid(2)];
    const query = vi.fn(async () => ({ rows: ids.map((id) => ({ id })) }));

    const result = await getExpiredIdentifierPage({ query }, NIL_UUID, 100);

    expect(result).toEqual({ ids, nextCursor: null });
  });

  test('returns the last id as nextCursor when a full page is returned', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => uuid(i));
    const query = vi.fn(async () => ({ rows: ids.map((id) => ({ id })) }));

    const result = await getExpiredIdentifierPage({ query }, NIL_UUID, 100);

    expect(result.nextCursor).toBe(uuid(99));
    expect(result.ids).toHaveLength(100);
  });

  test('returns empty ids and null nextCursor when no rows come back', async () => {
    const query = vi.fn(async () => ({ rows: [] }));

    const result = await getExpiredIdentifierPage({ query });

    expect(result).toEqual({ ids: [], nextCursor: null });
  });
});
