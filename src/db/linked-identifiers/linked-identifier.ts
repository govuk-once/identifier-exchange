import { toIsoString } from '../to-iso-string.js';

/** linked_service of idx anchor rows, whose linked_service_id is the idx_id. */
export const IDX_SERVICE = 'idx';

/**
 * Services whose identifiers are anchored: linking one mints an idx anchor
 * (and so an idx_id) for it if it does not have one yet.
 */
export const ANCHORING_SERVICES = ['app', 'web'] as const;

/**
 * A linked_identifiers row as the pg driver returns it (snake_case columns).
 * Schema: src/db/schema/linked_identifiers.sql.
 */
export interface LinkedIdentifierDSQL {
  id: string;
  service: string;
  service_id: string;
  linked_service: string;
  linked_service_id: string;
  scope: string | null;
  scope_id: string | null;
  /** NULL on idx anchor rows (linked_service = 'idx'). */
  idx_id: string | null;
  created_at: Date | string;
  /** When the link expires; NULL means never. */
  ttl: Date | string | null;
}

/** A linked_identifiers row as handlers and domain logic see it (camelCase). */
export interface LinkedIdentifier {
  id: string;
  service: string;
  serviceId: string;
  linkedService: string;
  linkedServiceId: string;
  scope: string | null;
  scopeId: string | null;
  /** Null on idx anchor rows (linkedService = 'idx'). */
  idxId: string | null;
  /** ISO 8601, UTC. */
  createdAt: string;
  /** When the link expires, ISO 8601, UTC; null means never. */
  ttl: string | null;
}

/** Maps a database row to the camelCase DTO, keeping nulls as null. */
export const toLinkedIdentifier = (row: LinkedIdentifierDSQL): LinkedIdentifier => ({
  id: row.id,
  service: row.service,
  serviceId: row.service_id,
  linkedService: row.linked_service,
  linkedServiceId: row.linked_service_id,
  scope: row.scope,
  scopeId: row.scope_id,
  idxId: row.idx_id,
  createdAt: toIsoString(row.created_at, 'linked_identifiers.created_at'),
  ttl: row.ttl === null ? null : toIsoString(row.ttl, 'linked_identifiers.ttl'),
});
