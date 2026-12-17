import type { Queryable } from '../dsql-clients.js';

export const PAGE_SIZE = 100;

// UUID comparison with a cursor UUID for stable pagination.
// The nil UUID sorts before every real UUID (all-zero), so it is a safe starting cursor.
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

// Cursor-based pagination over expired rows, ordered by id.
// ttl IS NOT NULL guards against rows with no expiry (they should never expire).
export const GET_EXPIRED_IDENTIFIERS_SQL = `
SELECT id FROM linked_identifiers
WHERE ttl IS NOT NULL
  AND ttl < now()
  AND id > $1::uuid
ORDER BY id
LIMIT $2
`;

export interface GetExpiredIdentifierPageResult {
  ids: string[];
  /** Next cursor to pass to the following page call; null when this is the last page. */
  nextCursor: string | null;
}

export const getExpiredIdentifierPage = async (
  db: Queryable,
  cursor: string = NIL_UUID,
  pageSize = PAGE_SIZE,
): Promise<GetExpiredIdentifierPageResult> => {
  const { rows } = await db.query(GET_EXPIRED_IDENTIFIERS_SQL, [cursor, pageSize]);
  const ids = (rows as unknown as { id: string }[]).map(({ id }) => id);

  return {
    ids,
    nextCursor: ids.length === pageSize ? (ids.at(-1) ?? null) : null,
  };
};
