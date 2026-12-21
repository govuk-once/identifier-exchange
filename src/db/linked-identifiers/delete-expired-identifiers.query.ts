import type { Queryable } from '../dsql-clients.js';

export const DELETE_ATTRIBUTES_SQL = `
DELETE FROM identifier_attributes WHERE linked_identifier_id = $1::uuid
`;

// AND ttl < now() makes the delete idempotent: a record already deleted or whose
// TTL was removed by the time the processor runs is a no-op.
export const DELETE_LINK_SQL = `
DELETE FROM linked_identifiers WHERE id = $1::uuid AND ttl IS NOT NULL AND ttl < now()
`;

/**
 * Deletes a specific expired linked_identifiers row and its identifier_attributes.
 * Idempotent: safe to run more than once for the same id.
 * Run inside runInTransaction.
 */
export const deleteExpiredIdentifier = async (tx: Queryable, id: string): Promise<void> => {
  await tx.query(DELETE_ATTRIBUTES_SQL, [id]);
  await tx.query(DELETE_LINK_SQL, [id]);
};
