import type { Queryable } from '../dsql-clients.js';
import {
  ANCHORING_SERVICES,
  IDX_SERVICE,
  type LinkedIdentifier,
  type LinkedIdentifierDSQL,
  toLinkedIdentifier,
} from './linked-identifier.js';

export interface LinkIdentifierInput {
  service: string;
  serviceId: string;
  linkedService: string;
  linkedServiceId: string;
  scope?: string | undefined;
  scopeId?: string | undefined;
  /** When the link expires, ISO 8601. Omitted: a new link never expires; a live one is unchanged. */
  ttl?: string | undefined;
}

export interface LinkIdentifierResult {
  link: LinkedIdentifier;
  /** True for a new or renewed (previously expired) link; false when a live one already existed. */
  created: boolean;
}

const COLUMNS =
  'id, service, service_id, linked_service, linked_service_id, scope, scope_id, idx_id, created_at, ttl';

// Compile-time constants, so safe to inline as SQL literals.
const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;
const IDX = sqlLiteral(IDX_SERVICE);
const ANCHORING = ANCHORING_SERVICES.map(sqlLiteral).join(', ');

/**
 * One round trip that, in a single statement:
 *
 * 1. for an anchoring service, inserts an idx anchor for (service, service_id)
 *    with the minted idx_id ($7), unless one already exists;
 * 2. resolves the idx_id from the new anchor or the existing one (NULL for a
 *    non-anchoring service with no anchor);
 * 3. inserts the link with that idx_id and the given ttl ($8, NULL for never
 *    expires), unless the same link exists. If that link:
 *    - has expired (ttl passed), it is renewed in place, as the unique index
 *      leaves no room for a second row: its ttl, idx_id and created_at are set
 *      as for a new link. Its id, and so any saved attributes, are kept
 *      (readwrite_role cannot DELETE them);
 *    - is live, only its ttl is updated, and only when a different one is
 *      given: omitting ttl never removes an expiry;
 * 4. returns the new or renewed link with created = true, or the existing
 *    live one with created = false. An expired link is never returned. A row
 *    was created or renewed here exactly when its created_at is now(), the
 *    transaction's start time.
 *
 * Every CTE sees the same snapshot, which is why steps 2 and 4 union the
 * RETURNING rows with a lookup rather than re-reading the table. Concurrent
 * requests for the same link conflict at COMMIT (DSQL OCC); the retry then
 * finds the committed row and returns it with created = false.
 *
 * Parameters are cast because each is used in more than one place, where
 * Postgres could otherwise deduce different types. Service ids are TEXT; an
 * anchor's linked_service_id holds the idx_id, so it is cast back to uuid for
 * the link's idx_id.
 */
export const LINK_IDENTIFIER_SQL = `
WITH
inserted_anchor AS (
    INSERT INTO linked_identifiers (id, service, service_id, linked_service, linked_service_id, idx_id)
    SELECT gen_random_uuid(), $1::text, $2::text, ${IDX}, $7::text, NULL
    WHERE $1::text IN (${ANCHORING})
    ON CONFLICT (service, service_id) WHERE linked_service = ${IDX} DO NOTHING
    RETURNING linked_service_id AS idx_val
),
resolved_anchor AS (
    SELECT idx_val FROM inserted_anchor
    UNION ALL
    SELECT linked_service_id AS idx_val
    FROM linked_identifiers
    WHERE service = $1::text
      AND service_id = $2::text
      AND linked_service = ${IDX}
      AND NOT EXISTS (SELECT 1 FROM inserted_anchor)
    LIMIT 1
),
inserted_link AS (
    INSERT INTO linked_identifiers (
        id, service, service_id, linked_service, linked_service_id, scope, scope_id, idx_id, ttl
    )
    SELECT
        gen_random_uuid(), $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, ra.idx_val::uuid, $8::timestamptz
    FROM (SELECT 1) AS dummy
    LEFT JOIN resolved_anchor ra ON TRUE
    ON CONFLICT (
        service, service_id, linked_service, linked_service_id, COALESCE(scope, ''), COALESCE(scope_id, '')
    ) DO UPDATE
    SET
        ttl = EXCLUDED.ttl,
        idx_id = CASE
            WHEN linked_identifiers.ttl <= now() THEN EXCLUDED.idx_id
            ELSE linked_identifiers.idx_id
        END,
        created_at = CASE
            WHEN linked_identifiers.ttl <= now() THEN now()
            ELSE linked_identifiers.created_at
        END
    WHERE linked_identifiers.ttl <= now()
       OR (EXCLUDED.ttl IS NOT NULL AND linked_identifiers.ttl IS DISTINCT FROM EXCLUDED.ttl)
    RETURNING ${COLUMNS}, created_at = now() AS created
)
SELECT ${COLUMNS}, created
FROM inserted_link
UNION ALL
SELECT ${COLUMNS}, FALSE AS created
FROM linked_identifiers
WHERE service = $1::text
  AND service_id = $2::text
  AND linked_service = $3::text
  AND linked_service_id = $4::text
  AND COALESCE(scope, '') = COALESCE($5::text, '')
  AND COALESCE(scope_id, '') = COALESCE($6::text, '')
  AND NOT EXISTS (SELECT 1 FROM inserted_link)
LIMIT 1
`;

/**
 * Links two identifiers, minting an idx anchor first when the service is an
 * anchoring one (see LINK_IDENTIFIER_SQL). Idempotent: run it in a
 * transaction, with `mintedIdxId` a fresh UUID per attempt.
 */
export const linkIdentifier = async (
  tx: Queryable,
  input: LinkIdentifierInput,
  mintedIdxId: string,
): Promise<LinkIdentifierResult> => {
  const { rows } = await tx.query(LINK_IDENTIFIER_SQL, [
    input.service,
    input.serviceId,
    input.linkedService,
    input.linkedServiceId,
    input.scope ?? null,
    input.scopeId ?? null,
    mintedIdxId,
    input.ttl ?? null,
  ]);
  const row = rows[0] as unknown as (LinkedIdentifierDSQL & { created: boolean }) | undefined;
  if (!row) {
    // The insert conflicted with a link committed after this transaction's
    // snapshot, so the fallback lookup cannot see it. Report it as a
    // serialization failure so runInTransaction retries with a new snapshot.
    throw Object.assign(new Error('Link conflicted with a concurrent insert'), { code: '40001' });
  }
  const { created, ...linkRow } = row;
  return { link: toLinkedIdentifier(linkRow), created };
};
