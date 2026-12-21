import { describe, expect, it, vi } from 'vitest';
import type { LinkedIdentifierDSQL } from './linked-identifier.js';
import {
  GET_ALL_IDENTIFIERS_SQL,
  getAllIdentifiers,
  toAllIdentifiers,
} from './get-all-identifiers.query.js';

const APP_ID = 'app-user-1';
const DVLA_ID = 'dvla-user-1';
const HMRC_ID = 'hmrc-user-1';
const IDX_ID = '00000000-0000-0000-0000-000000000001';
const LINK_1 = '00000000-0000-0000-0000-000000000010';
const LINK_2 = '00000000-0000-0000-0000-000000000011';

const row = (overrides: Partial<LinkedIdentifierDSQL> = {}): LinkedIdentifierDSQL => ({
  id: LINK_1,
  service: 'App',
  service_id: APP_ID,
  linked_service: 'DVLA',
  linked_service_id: DVLA_ID,
  scope: null,
  scope_id: null,
  idx_id: IDX_ID,
  created_at: new Date('2026-11-26T12:00:00Z'),
  ttl: null,
  ...overrides,
});

describe('GET_ALL_IDENTIFIERS_SQL', () => {
  const sql = GET_ALL_IDENTIFIERS_SQL.replace(/\s+/g, ' ');

  it('contains a caller_group CTE', () => {
    expect(sql).toContain('WITH caller_group AS');
  });

  it('resolves idx_id via Case A (direct link membership)', () => {
    expect(sql).toContain('service = $1 AND service_id = $2');
    expect(sql).toContain('linked_service = $1 AND linked_service_id = $2');
  });

  it('resolves idx_id via Case B (idx anchor row)', () => {
    expect(sql).toContain("linked_service = 'idx'");
    expect(sql).toContain('linked_service_id::uuid AS idx_id');
  });

  it('excludes idx anchor rows from the result', () => {
    expect(sql).toContain("li.linked_service != 'idx'");
    expect(sql).toContain("li.service != 'idx'");
  });

  it('filters by scope using $3 (NULL means unscoped)', () => {
    expect(sql).toContain('$3::text IS NULL AND li.scope IS NULL');
    expect(sql).toContain('li.scope = $3');
  });

  it('filters by scope_id using $4 (NULL means scope_id IS NULL)', () => {
    expect(sql).toContain('$4::text IS NULL AND li.scope_id IS NULL');
    expect(sql).toContain('li.scope_id = $4');
  });

  it('selects ttl, which toLinkedIdentifier maps', () => {
    expect(sql).toContain('li.created_at, li.ttl FROM');
  });

  it('orders results newest first', () => {
    expect(sql).toContain('ORDER BY li.created_at DESC');
  });
});

describe('toAllIdentifiers', () => {
  it('maps a single row to a LinkedIdentifier DTO', () => {
    const result = toAllIdentifiers([row()]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: LINK_1,
      service: 'App',
      serviceId: APP_ID,
      linkedService: 'DVLA',
      linkedServiceId: DVLA_ID,
      scope: null,
      scopeId: null,
      idxId: IDX_ID,
      createdAt: '2026-11-26T12:00:00.000Z',
    });
  });

  it('maps multiple rows without deduplication', () => {
    const result = toAllIdentifiers([
      row(),
      row({ id: LINK_2, linked_service: 'HMRC', linked_service_id: HMRC_ID }),
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]?.linkedService).toBe('DVLA');
    expect(result[1]?.linkedService).toBe('HMRC');
  });

  it('returns an empty array for no rows', () => {
    expect(toAllIdentifiers([])).toEqual([]);
  });
});

describe('getAllIdentifiers', () => {
  it('passes null for scope and scopeId when not provided (unscoped)', async () => {
    const db = { query: vi.fn(async () => ({ rows: [{ ...row() }] })) };
    const result = await getAllIdentifiers(db, { service: 'App', serviceId: APP_ID });

    expect(db.query).toHaveBeenCalledWith(GET_ALL_IDENTIFIERS_SQL, ['App', APP_ID, null, null]);
    expect(result).toHaveLength(1);
  });

  it('passes scope and scopeId as params when provided', async () => {
    const db = { query: vi.fn(async () => ({ rows: [] })) };
    await getAllIdentifiers(db, {
      service: 'App',
      serviceId: APP_ID,
      scope: 'driving',
      scopeId: 'scope-1',
    });

    expect(db.query).toHaveBeenCalledWith(GET_ALL_IDENTIFIERS_SQL, [
      'App',
      APP_ID,
      'driving',
      'scope-1',
    ]);
  });

  it('passes scope with null scopeId when only scope is provided', async () => {
    const db = { query: vi.fn(async () => ({ rows: [] })) };
    await getAllIdentifiers(db, { service: 'App', serviceId: APP_ID, scope: 'driving' });

    expect(db.query).toHaveBeenCalledWith(GET_ALL_IDENTIFIERS_SQL, [
      'App',
      APP_ID,
      'driving',
      null,
    ]);
  });

  it('returns an empty array when no rows come back', async () => {
    const db = { query: vi.fn(async () => ({ rows: [] })) };
    const result = await getAllIdentifiers(db, { service: 'App', serviceId: APP_ID });
    expect(result).toEqual([]);
  });
});
