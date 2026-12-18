import { describe, expect, test, vi } from 'vitest';
import {
  GET_LINKED_IDENTIFIER_SQL,
  type GetLinkedIdentifierRowDSQL,
  findLinkedIdentifiers,
  toLinkedIdentifiersWithAttributes,
} from './get-linked-identifier.query.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const DVLA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const IDX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LINK_1 = '0f0e0d0c-0b0a-4909-8807-060504030201';
const LINK_2 = '1f0e0d0c-0b0a-4909-8807-060504030201';

const row = (overrides: Partial<GetLinkedIdentifierRowDSQL> = {}): GetLinkedIdentifierRowDSQL => ({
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
  attribute_id: null,
  attribute_name: null,
  attribute_value: null,
  attribute_data_key: null,
  attribute_created_at: null,
  ...overrides,
});

const attributeColumns = (id: string, name: string) => ({
  attribute_id: id,
  attribute_name: name,
  attribute_value: `enc-${name}`,
  attribute_data_key: `key-${name}`,
  attribute_created_at: '2026-11-26 12:30:00+00',
});

describe('GET_LINKED_IDENTIFIER_SQL', () => {
  const sql = GET_LINKED_IDENTIFIER_SQL.replace(/\s+/g, ' ');

  test('resolves the group from either side of a link and from an idx anchor', () => {
    expect(sql).toContain(
      '(service = $1 AND service_id = $2) OR (linked_service = $1 AND linked_service_id = $2)',
    );
    expect(sql).toContain(
      "SELECT linked_service_id::uuid AS idx_id FROM linked_identifiers WHERE service = $1 AND service_id = $2 AND linked_service = 'idx'",
    );
  });

  test('matches exactly the two identifiers, stored either way round', () => {
    expect(sql).toContain(
      '(li.service = $1 AND li.service_id = $2 AND li.linked_service = $3 AND li.linked_service_id = $4) OR (li.service = $3 AND li.service_id = $4 AND li.linked_service = $1 AND li.linked_service_id = $2)',
    );
  });

  test('leaves out links whose ttl has passed; a NULL ttl never expires', () => {
    expect(sql).toContain('AND (li.ttl IS NULL OR li.ttl > now()) ORDER BY');
  });

  test('returns links in any scope', () => {
    expect(sql).not.toContain('scope IS NULL');
  });
});

describe('toLinkedIdentifiersWithAttributes', () => {
  test('maps a link with no attributes to a camelCase DTO with an empty attribute list', () => {
    expect(toLinkedIdentifiersWithAttributes([row()])).toEqual([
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
        attributes: [],
      },
    ]);
  });

  test('folds one row per attribute into one link per id, keeping query order', () => {
    const links = toLinkedIdentifiersWithAttributes([
      row({ id: LINK_2, ...attributeColumns('a3', 'att1') }),
      row(attributeColumns('a1', 'att1')),
      row(attributeColumns('a2', 'att2')),
    ]);

    expect(links.map(({ id }) => id)).toEqual([LINK_2, LINK_1]);
    expect(links[1]?.attributes).toEqual([
      {
        id: 'a1',
        linkedIdentifierId: LINK_1,
        name: 'att1',
        value: 'enc-att1',
        dataKey: 'key-att1',
        createdAt: '2026-11-26T12:30:00.000Z',
      },
      expect.objectContaining({ id: 'a2', name: 'att2', linkedIdentifierId: LINK_1 }),
    ]);
  });

  test('returns nothing for no rows', () => {
    expect(toLinkedIdentifiersWithAttributes([])).toEqual([]);
  });
});

describe('findLinkedIdentifiers', () => {
  test('binds the four path values in order', async () => {
    const query = vi.fn(async () => ({ rows: [row()] }));

    const links = await findLinkedIdentifiers({ query } as never, {
      service: 'App',
      serviceId: APP_ID,
      linkedService: 'DVLA',
      linkedServiceId: DVLA_ID,
    });

    expect(query).toHaveBeenCalledWith(GET_LINKED_IDENTIFIER_SQL, ['App', APP_ID, 'DVLA', DVLA_ID]);
    expect(links).toHaveLength(1);
  });
});
