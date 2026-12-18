import type { Queryable } from '../dsql-clients.js';
import {
  type LinkedIdentifier,
  type LinkedIdentifierDSQL,
  toLinkedIdentifier,
} from './linked-identifier.js';

/**
 * Returns every link in the caller's idx_id group, filtered to the requested
 * scope (or unscoped links when no scope is given). Excludes idx anchor rows.
 *
 * $1 = caller service, $2 = caller service_id,
 * $3 = scope (NULL → unscoped only), $4 = scope_id (NULL → scope_id IS NULL).
 *
 * caller_group resolves the idx_id the same way as EXCHANGE_IDENTIFIER_SQL:
 * Case A — the caller appears on either side of a non-anchor link.
 * Case B — the caller has an idx anchor row (linked_service = 'idx').
 */
export const GET_ALL_IDENTIFIERS_SQL = `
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
      AND linked_service = 'idx'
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
    li.ttl
FROM linked_identifiers li
INNER JOIN caller_group cg ON li.idx_id = cg.idx_id
WHERE li.linked_service != 'idx'
  AND li.service != 'idx'
  AND (($3::text IS NULL AND li.scope IS NULL) OR li.scope = $3)
  AND (($4::text IS NULL AND li.scope_id IS NULL) OR li.scope_id = $4)
ORDER BY li.created_at DESC`;

export interface GetAllIdentifiersParams {
  service: string;
  serviceId: string;
  /** Undefined means unscoped: only links where scope IS NULL are returned. */
  scope?: string;
  /** Undefined means scope_id IS NULL. */
  scopeId?: string;
}

/** Maps the flat result rows to camelCase DTOs (1:1, no folding needed). */
export const toAllIdentifiers = (rows: readonly LinkedIdentifierDSQL[]): LinkedIdentifier[] =>
  rows.map(toLinkedIdentifier);

/** Runs the get-all-identifiers query. An empty result means no idx_id group. */
export const getAllIdentifiers = async (
  db: Queryable,
  { service, serviceId, scope, scopeId }: GetAllIdentifiersParams,
): Promise<LinkedIdentifier[]> => {
  const { rows } = await db.query(GET_ALL_IDENTIFIERS_SQL, [
    service,
    serviceId,
    scope ?? null,
    scopeId ?? null,
  ]);
  return toAllIdentifiers(rows as unknown as LinkedIdentifierDSQL[]);
};
