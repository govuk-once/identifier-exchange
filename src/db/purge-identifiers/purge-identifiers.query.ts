import type { Queryable } from '../dsql-clients.js';
import { ANCHORING_SERVICES, IDX_SERVICE } from '../linked-identifiers/linked-identifier.js';
import { DELETE_ATTRIBUTES_SQL } from '../unlink-identifiers/unlink-identifier.query.js';

export interface PurgeIdentifiersInput {
  /** An anchoring service: app or web. */
  domain: string;
  domainId: string;
}

export interface PurgeIdentifiersResult {
  /** The purged anchor's idx_id; null when the identifier had no anchor. */
  idxId: string | null;
  /** IDs of every linked_identifiers row deleted, the anchor's first. */
  removedLinkIds: string[];
}

// Compile-time constants, so safe to inline as SQL literals.
const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;
const ANCHORING = ANCHORING_SERVICES.map(sqlLiteral).join(', ');

// Deleting the anchor also resolves the idx_id (its linked_service_id), so
// there is no separate lookup. The service filter keeps this to anchoring
// services even if validation were bypassed.
export const DELETE_ANCHOR_SQL = `
DELETE FROM linked_identifiers
WHERE service = $1::text
  AND service_id = $2::text
  AND linked_service = '${IDX_SERVICE}'
  AND service IN (${ANCHORING})
RETURNING id, linked_service_id AS idx_id`;

// Every link in the anchor's group. Anchor rows have a NULL idx_id, so this
// never reaches another anchor.
export const DELETE_GROUP_LINKS_SQL = `
DELETE FROM linked_identifiers
WHERE idx_id = $1::uuid
RETURNING id`;

/**
 * Hard-deletes the idx anchor of (domain, domainId), every link sharing its
 * idx_id, and the identifier_attributes of all of them (DSQL has no foreign
 * keys, so nothing cascades).
 *
 * Run it inside runInTransaction: it is safe to repeat. Without an anchor it
 * deletes nothing and returns idxId null.
 */
export const purgeIdentifiers = async (
  tx: Queryable,
  input: PurgeIdentifiersInput,
): Promise<PurgeIdentifiersResult> => {
  const { rows: anchors } = await tx.query(DELETE_ANCHOR_SQL, [input.domain, input.domainId]);
  // The anchor unique index allows at most one.
  const anchor = (anchors as unknown as { id: string; idx_id: string }[])[0];
  if (!anchor) {
    return { idxId: null, removedLinkIds: [] };
  }

  const { rows: links } = await tx.query(DELETE_GROUP_LINKS_SQL, [anchor.idx_id]);
  const removedLinkIds = [anchor.id, ...(links as unknown as { id: string }[]).map(({ id }) => id)];
  await tx.query(DELETE_ATTRIBUTES_SQL, [removedLinkIds]);

  return { idxId: anchor.idx_id, removedLinkIds };
};
