import type { Queryable } from '../dsql-clients.js';
import { IDX_SERVICE } from '../linked-identifiers/linked-identifier.js';

export interface UnlinkIdentifierInput {
  service: string;
  serviceId: string;
  linkedService: string;
  /** Omitted: every linkedServiceId. */
  linkedServiceId?: string | undefined;
  /** Omitted: any scope, including none. */
  scope?: string | undefined;
  /** Omitted: any scope_id, including none. */
  scopeId?: string | undefined;
}

export interface UnlinkIdentifierResult {
  /** IDs of the linked_identifiers rows deleted; empty when none matched. */
  removedLinkIds: string[];
}

// An omitted optional parameter (NULL) matches any value. linked_service <>
// idx keeps anchor rows out even if validation were bypassed.
export const DELETE_LINKS_SQL = `
DELETE FROM linked_identifiers
WHERE service = $1::text
  AND service_id = $2::uuid
  AND linked_service = $3::text
  AND linked_service <> '${IDX_SERVICE}'
  AND ($4::uuid IS NULL OR linked_service_id = $4::uuid)
  AND ($5::text IS NULL OR scope = $5::text)
  AND ($6::text IS NULL OR scope_id = $6::text)
RETURNING id`;

// DSQL has no foreign keys, so attributes are removed explicitly.
export const DELETE_ATTRIBUTES_SQL = `
DELETE FROM identifier_attributes WHERE linked_identifier_id = ANY($1::uuid[])`;

/**
 * Hard-deletes the matching links and their identifier_attributes. The idx
 * anchor is always kept, even when its last link goes: a later re-link then
 * gets the same idx_id, and downstream (UDP) data held against it stays
 * reachable. Removing an anchor needs a full purge, not an unlink.
 *
 * Run it inside runInTransaction: it is safe to repeat, and a run with
 * nothing to match deletes nothing and reports no removed links.
 */
export const unlinkIdentifier = async (
  tx: Queryable,
  input: UnlinkIdentifierInput,
): Promise<UnlinkIdentifierResult> => {
  const { rows } = await tx.query(DELETE_LINKS_SQL, [
    input.service,
    input.serviceId,
    input.linkedService,
    input.linkedServiceId ?? null,
    input.scope ?? null,
    input.scopeId ?? null,
  ]);
  const removedLinkIds = (rows as unknown as { id: string }[]).map(({ id }) => id);
  if (removedLinkIds.length > 0) {
    await tx.query(DELETE_ATTRIBUTES_SQL, [removedLinkIds]);
  }
  return { removedLinkIds };
};
