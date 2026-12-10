import type { Queryable } from '../dsql-clients.js';
import { IDX_SERVICE } from '../linked-identifiers/linked-identifier.js';

export interface PurgeIdentifiersInput {
  service: string;
  serviceId: string;
}

export interface PurgeIdentifierResult {
  removedLinkIds: string[];
}

export const PURGE_IDENTIFIERS_SQL = `
DELETE FROM linked_identifiers
WHERE service = $1::text
  AND service_id = $2::text
  AND linked_service = $3::text
  AND linked_service <> '${IDX_SERVICE}'
RETURNING id`;

// DSQL has no foreign keys, so attributes are removed explicitly.
export const DELETE_ATTRIBUTES_SQL = `
DELETE FROM identifier_attributes WHERE linked_identifier_id = ANY($1::uuid[])`;

export const purgeIdentifiers = async (
  tx: Queryable,
  input: PurgeIdentifiersInput,
): Promise<PurgeIdentifierResult> => {
  const { rows } = await tx.query(PURGE_IDENTIFIERS_SQL, [input.service, input.serviceId]);

  const removedLinkIds = (rows as unknown as { id: string }[]).map(({ id }) => id);
  if (removedLinkIds.length > 0) {
    await tx.query(DELETE_ATTRIBUTES_SQL, [removedLinkIds]);
  }
  return { removedLinkIds };
};
