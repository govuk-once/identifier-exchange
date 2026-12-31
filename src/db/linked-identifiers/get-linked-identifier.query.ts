import type { Queryable } from '../dsql-clients.js';
import {
  type IdentifierAttribute,
  IdentifierAttributeDto,
} from '../identifier-attributes/identifier-attribute.js';
import {
  IDX_SERVICE,
  type LinkedIdentifier,
  type LinkedIdentifierDSQL,
  toLinkedIdentifier,
} from './linked-identifier.js';

/**
 * Link lookup: resolves the caller's idx_id group, then returns every link in
 * that group between exactly ($1, $2) and ($3, $4), stored either way round,
 * with its (still encrypted) attributes. One row per link and attribute; a
 * link with no attributes has one row with NULL attribute columns. Scoped and
 * unscoped links are both returned.
 *
 * Expired links are left out: a link whose ttl has passed is treated as gone.
 * A NULL ttl never expires. now() is the transaction's start time. The filter
 * is on the returned link only: any link returned has the caller on it, so it
 * resolves the group itself, and an expired row elsewhere cannot add one.
 *
 * $1 = service, $2 = service_id, $3 = linked service, $4 = linked service_id.
 *
 * caller_group finds the idx_id either from a link row the caller is on (Case
 * A, either side) or from the caller's idx anchor row, whose linked_service_id
 * is the idx_id (Case B, cast from the TEXT column). Anchor rows have a NULL
 * idx_id, so they never join to the group: looking up a link to 'idx' finds
 * nothing.
 */
export const GET_LINKED_IDENTIFIER_SQL = `
WITH caller_group AS (
    SELECT idx_id
    FROM linked_identifiers
    WHERE idx_id IS NOT NULL
      AND (
          (service = $1 AND service_id = $2)
          OR (linked_service = $1 AND linked_service_id = $2)
      )
    UNION
    SELECT linked_service_id::uuid AS idx_id
    FROM linked_identifiers
    WHERE service = $1
      AND service_id = $2
      AND linked_service = '${IDX_SERVICE}'
)
SELECT
    li.id,
    li.service,
    li.service_id,
    li.linked_service,
    li.linked_service_id,
    li.scope,
    li.scope_id,
    li.idx_id,
    li.created_at,
    li.ttl,
    ia.id AS attribute_id,
    ia.name AS attribute_name,
    ia.value AS attribute_value,
    ia.data_key AS attribute_data_key,
    ia.created_at AS attribute_created_at
FROM linked_identifiers li
INNER JOIN caller_group cg ON li.idx_id = cg.idx_id
LEFT JOIN identifier_attributes ia ON ia.linked_identifier_id = li.id
WHERE (
    (li.service = $1 AND li.service_id = $2 AND li.linked_service = $3 AND li.linked_service_id = $4)
    OR (li.service = $3 AND li.service_id = $4 AND li.linked_service = $1 AND li.linked_service_id = $2)
)
  AND (li.ttl IS NULL OR li.ttl > now())
ORDER BY li.created_at DESC, ia.name ASC`;

/** A row of GET_LINKED_IDENTIFIER_SQL as the pg driver returns it. */
export interface GetLinkedIdentifierRowDSQL extends LinkedIdentifierDSQL {
  attribute_id: string | null;
  attribute_name: string | null;
  attribute_value: string | null;
  attribute_data_key: string | null;
  attribute_created_at: Date | string | null;
}

/** A link with its attributes. */
export interface LinkedIdentifierWithAttributes<
  TAttribute = IdentifierAttribute,
> extends LinkedIdentifier {
  /** In attribute name order; empty when the link has none. */
  attributes: TAttribute[];
}

export interface GetLinkedIdentifierParams {
  service: string;
  serviceId: string;
  linkedService: string;
  linkedServiceId: string;
}

/**
 * Folds the one-row-per-attribute result into one DTO per link, keeping the
 * query's order (newest link first, attributes by name).
 */
export const toLinkedIdentifiersWithAttributes = (
  rows: readonly GetLinkedIdentifierRowDSQL[],
): LinkedIdentifierWithAttributes[] => {
  const byId = new Map<string, LinkedIdentifierWithAttributes>();
  for (const row of rows) {
    let link = byId.get(row.id);
    if (!link) {
      link = { ...toLinkedIdentifier(row), attributes: [] };
      byId.set(row.id, link);
    }
    if (
      row.attribute_id !== null &&
      row.attribute_name !== null &&
      row.attribute_value !== null &&
      row.attribute_data_key !== null &&
      row.attribute_created_at !== null
    ) {
      link.attributes.push(
        IdentifierAttributeDto.fromRow({
          id: row.attribute_id,
          linked_identifier_id: row.id,
          name: row.attribute_name,
          value: row.attribute_value,
          data_key: row.attribute_data_key,
          created_at: row.attribute_created_at,
        }),
      );
    }
  }
  return [...byId.values()];
};

/** Runs the lookup. An empty result means no group or no such link. */
export const findLinkedIdentifiers = async (
  db: Queryable,
  { service, serviceId, linkedService, linkedServiceId }: GetLinkedIdentifierParams,
): Promise<LinkedIdentifierWithAttributes[]> => {
  const { rows } = await db.query(GET_LINKED_IDENTIFIER_SQL, [
    service,
    serviceId,
    linkedService,
    linkedServiceId,
  ]);
  return toLinkedIdentifiersWithAttributes(rows as unknown as GetLinkedIdentifierRowDSQL[]);
};
