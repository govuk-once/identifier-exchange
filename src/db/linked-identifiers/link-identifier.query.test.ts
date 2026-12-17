import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { LINK_IDENTIFIER_SQL, linkIdentifier } from './link-identifier.query.js';

const schema = readFileSync(new URL('../schema/linked_identifiers.sql', import.meta.url), 'utf8');
const squash = (text: string) =>
  text.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')');

describe('LINK_IDENTIFIER_SQL', () => {
  test('mints anchors only for the anchoring services', () => {
    expect(LINK_IDENTIFIER_SQL).toContain("WHERE $1::text IN ('app', 'web')");
  });

  // ON CONFLICT only infers a unique index whose columns (and predicate)
  // match exactly; otherwise Postgres errors at runtime.
  test('conflict targets match the unique indexes in the schema', () => {
    const sql = squash(LINK_IDENTIFIER_SQL);
    const indexes = squash(schema);

    expect(sql).toContain(
      "ON CONFLICT (service, service_id) WHERE linked_service = 'idx' DO NOTHING",
    );
    expect(indexes).toContain("(service, service_id) WHERE linked_service = 'idx'");

    const linkColumns =
      "service, service_id, linked_service, linked_service_id, COALESCE(scope, ''), COALESCE(scope_id, '')";
    expect(sql).toContain(`ON CONFLICT (${linkColumns}) DO UPDATE`);
    expect(indexes).toContain(
      `idx_linked_identifiers_unique_link ON linked_identifiers (${linkColumns})`,
    );
  });

  test('updates an existing link only when it has expired or is given a different ttl', () => {
    expect(squash(LINK_IDENTIFIER_SQL)).toContain(
      'WHERE linked_identifiers.ttl <= now() OR (EXCLUDED.ttl IS NOT NULL AND linked_identifiers.ttl IS DISTINCT FROM EXCLUDED.ttl) RETURNING',
    );
  });
});

describe('linkIdentifier', () => {
  test('maps the row to the DTO and returns the created flag beside it', async () => {
    const query = vi.fn(async () => ({
      rows: [
        {
          id: 'l',
          service: 'web',
          service_id: 'd',
          linked_service: 'hmrc',
          linked_service_id: 'h',
          scope: null,
          scope_id: null,
          idx_id: null,
          created_at: '2026-11-27T12:00:00Z',
          ttl: null,
          created: false,
        },
      ],
    }));

    const result = await linkIdentifier(
      { query },
      { service: 'web', serviceId: 'd', linkedService: 'hmrc', linkedServiceId: 'h' },
      'minted',
    );

    expect(result).toEqual({
      created: false,
      link: expect.objectContaining({
        id: 'l',
        idxId: null,
        createdAt: '2026-11-27T12:00:00.000Z',
      }),
    });
    expect(result.link).not.toHaveProperty('created');
  });

  test('an empty result is a retryable serialization failure', async () => {
    const query = vi.fn(async () => ({ rows: [] }));

    await expect(
      linkIdentifier(
        { query },
        { service: 'web', serviceId: 'd', linkedService: 'hmrc', linkedServiceId: 'h' },
        'minted',
      ),
    ).rejects.toMatchObject({ code: '40001' });
  });
});
