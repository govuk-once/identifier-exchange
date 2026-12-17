import { describe, expect, test, vi } from 'vitest';
import {
  EXCHANGE_IDENTIFIER_SQL,
  type ExchangeIdentifierRowDSQL,
  exchangedIds,
  findExchangedIdentifiers,
  toExchangedIdentifiers,
  toResolvedIdentifier,
} from './exchange-identifier.query.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const DVLA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const IDX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LINK_1 = '0f0e0d0c-0b0a-4909-8807-060504030201';
const LINK_2 = '1f0e0d0c-0b0a-4909-8807-060504030201';
const LINK_3 = '2f0e0d0c-0b0a-4909-8807-060504030201';

export const row = (
  overrides: Partial<ExchangeIdentifierRowDSQL> = {},
): ExchangeIdentifierRowDSQL => ({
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
  exchanged_id: DVLA_ID,
  exchanged_service: 'DVLA',
  attribute_id: null,
  attribute_name: null,
  attribute_value: null,
  attribute_data_key: null,
  attribute_created_at: null,
  ...overrides,
});

export const attributeColumns = (id: string, name: string) => ({
  attribute_id: id,
  attribute_name: name,
  attribute_value: `enc-${name}`,
  attribute_data_key: `key-${name}`,
  attribute_created_at: '2026-11-26 12:30:00+00',
});

describe('EXCHANGE_IDENTIFIER_SQL', () => {
  test('resolves the group from either side of a link and from an idx anchor', () => {
    const sql = EXCHANGE_IDENTIFIER_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain(
      '(service = $1 AND service_id = $2) OR (linked_service = $1 AND linked_service_id = $2)',
    );
    expect(sql).toContain(
      "SELECT linked_service_id::uuid AS idx_id FROM linked_identifiers WHERE service = $1 AND service_id = $2 AND linked_service = 'idx'",
    );
  });

  test('matches the target service on either side and resolves the exchanged ID from it', () => {
    const sql = EXCHANGE_IDENTIFIER_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('WHERE (li.linked_service = $3 OR li.service = $3)');
    expect(sql).toContain(
      'WHEN li.linked_service = $3 THEN li.linked_service_id WHEN li.service = $3 THEN li.service_id',
    );
  });

  test('follows only unscoped links', () => {
    const sql = EXCHANGE_IDENTIFIER_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('AND li.scope IS NULL AND li.scope_id IS NULL');
  });

  test('neither returns an expired link nor follows one to the group', () => {
    const sql = EXCHANGE_IDENTIFIER_SQL.replace(/\s+/g, ' ');
    expect(sql).toContain('AND (li.ttl IS NULL OR li.ttl > now()) ORDER BY');
    expect(sql).toContain('idx_id IS NOT NULL AND (ttl IS NULL OR ttl > now()) AND (');
    expect(sql).toContain("AND linked_service = 'idx' ) SELECT");
  });
});

describe('toExchangedIdentifiers', () => {
  test('maps a link with no attributes to a camelCase DTO with an empty attribute list', () => {
    expect(toExchangedIdentifiers([row()])).toEqual([
      {
        id: LINK_1,
        service: 'App',
        serviceId: APP_ID,
        linkedService: 'DVLA',
        linkedServiceId: DVLA_ID,
        scope: null,
        scopeId: null,
        idxId: IDX_ID,
        createdAt: '2026-11-26T12:00:00.000Z',
        ttl: null,
        exchangedId: DVLA_ID,
        exchangedService: 'DVLA',
        attributes: [],
      },
    ]);
  });

  test('folds one row per attribute into one DTO per link, keeping query order', () => {
    const links = toExchangedIdentifiers([
      row({ id: LINK_2, ...attributeColumns('a1', 'att1') }),
      row({ id: LINK_2, ...attributeColumns('a2', 'att2') }),
      row({ id: LINK_1 }),
    ]);

    expect(links.map((l) => l.id)).toEqual([LINK_2, LINK_1]);
    expect(links[0]?.attributes).toEqual([
      {
        id: 'a1',
        linkedIdentifierId: LINK_2,
        name: 'att1',
        value: 'enc-att1',
        dataKey: 'key-att1',
        createdAt: '2026-11-26T12:30:00.000Z',
      },
      expect.objectContaining({ id: 'a2', name: 'att2' }),
    ]);
    expect(links[1]?.attributes).toEqual([]);
  });

  test('returns nothing for no rows', () => {
    expect(toExchangedIdentifiers([])).toEqual([]);
  });
});

describe('exchangedIds', () => {
  test('lists each identifier once, newest link first', () => {
    const links = toExchangedIdentifiers([
      row({ id: LINK_2, exchanged_id: 'dvla-2' }),
      row({ id: LINK_1 }),
      row({ id: LINK_3 }),
    ]);

    expect(exchangedIds(links)).toEqual(['dvla-2', DVLA_ID]);
  });
});

describe('toResolvedIdentifier', () => {
  test('is the identifier, the newest link time and its attributes, without row ids', () => {
    const identity = toResolvedIdentifier(
      toExchangedIdentifiers([row({ ...attributeColumns('a1', 'att1') })]),
    );

    expect(identity).toEqual({
      exchangedId: DVLA_ID,
      createdAt: '2026-11-26T12:00:00.000Z',
      attributes: [expect.objectContaining({ id: 'a1', name: 'att1', value: 'enc-att1' })],
    });
    expect(identity).not.toHaveProperty('id');
    expect(identity).not.toHaveProperty('scope');
    expect(identity).not.toHaveProperty('idxId');
  });

  test('merges links to the same identifier; the newest link wins a shared attribute', () => {
    const identity = toResolvedIdentifier(
      toExchangedIdentifiers([
        row({ id: LINK_2, created_at: '2026-11-27 12:00:00+00', ...attributeColumns('n', 'b') }),
        row({ id: LINK_1, ...attributeColumns('o', 'b') }),
        row({ id: LINK_1, ...attributeColumns('a', 'a') }),
      ]),
    );

    expect(identity.createdAt).toBe('2026-11-27T12:00:00.000Z');
    expect(identity.attributes.map(({ id, name }) => [name, id])).toEqual([
      ['a', 'a'],
      ['b', 'n'],
    ]);
  });

  test.each([
    ['no links', []],
    ['links to two identifiers', [row({ id: LINK_2, exchanged_id: 'dvla-2' }), row()]],
  ])('refuses %s', (_, rows) => {
    expect(() => toResolvedIdentifier(toExchangedIdentifiers(rows))).toThrow(
      'Expected links to one identifier',
    );
  });
});

describe('findExchangedIdentifiers', () => {
  test('binds caller service, caller ID and target service as $1, $2, $3', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
      rows: [{ ...row() }],
    }));

    const links = await findExchangedIdentifiers(
      { query },
      { service: 'App', serviceId: APP_ID, linkedService: 'DVLA' },
    );

    expect(query).toHaveBeenCalledWith(EXCHANGE_IDENTIFIER_SQL, ['App', APP_ID, 'DVLA']);
    expect(links).toHaveLength(1);
  });
});
