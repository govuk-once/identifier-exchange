import type { Queryable } from '../dsql-clients.js';
import {
  type IdentifierAttribute,
  IdentifierAttributeDto,
} from '../identifier-attributes/identifier-attribute.js';
import {
  type LinkedIdentifier,
  type LinkedIdentifierDSQL,
  toLinkedIdentifier,
} from './linked-identifier.js';

/**
 * Bidirectional, unscoped exchange: resolves the caller's idx_id group, then
 * returns every unscoped link in that group that touches the target service,
 * on either side, with its (still encrypted) attributes. One row per link and
 * attribute; a link with no attributes has one row with NULL attribute
 * columns. Scoped links (e.g. per device) are left out: they are for a scoped
 * exchange, not yet built.
 *
 * Expired links are treated as gone: they are neither returned nor followed
 * to find the caller's group, as that could reach another identifier's live
 * links through a link that no longer holds. A NULL ttl never expires. now()
 * is the transaction's start time. Anchor rows are permanent, so their ttl is
 * not checked.
 *
 * $1 = caller service, $2 = caller service_id, $3 = target service.
 *
 * caller_group finds the idx_id either from a link row the caller is on (Case
 * A, either side) or from the caller's idx anchor row, whose linked_service_id
 * is the idx_id (Case B, cast from the TEXT column). Anchor rows have a NULL idx_id, so they never join
 * to the group and the idx_id is never "exchanged" as an identifier.
 */
export const EXCHANGE_IDENTIFIER_SQL = `
WITH caller_group AS (
    SELECT idx_id
    FROM linked_identifiers
    WHERE idx_id IS NOT NULL
      AND (ttl IS NULL OR ttl > now())
      AND (
          (service = $1 AND service_id = $2)
          OR (linked_service = $1 AND linked_service_id = $2)
      )
      AND (ttl IS NULL OR ttl > now())
    UNION
    SELECT linked_service_id::uuid AS idx_id
    FROM linked_identifiers
    WHERE service = $1
      AND service_id = $2
      AND linked_service = 'idx'
      AND (ttl IS NULL OR ttl > now())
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
    CASE
        WHEN li.linked_service = $3 THEN li.linked_service_id
        WHEN li.service = $3 THEN li.service_id
    END AS exchanged_id,
    $3::text AS exchanged_service,
    ia.id AS attribute_id,
    ia.name AS attribute_name,
    ia.value AS attribute_value,
    ia.data_key AS attribute_data_key,
    ia.created_at AS attribute_created_at
FROM linked_identifiers li
INNER JOIN caller_group cg ON li.idx_id = cg.idx_id
LEFT JOIN identifier_attributes ia ON ia.linked_identifier_id = li.id
WHERE (li.linked_service = $3 OR li.service = $3)
  AND li.scope IS NULL
  AND li.scope_id IS NULL
  AND (li.ttl IS NULL OR li.ttl > now())
ORDER BY li.created_at DESC, ia.name ASC`;

/** A row of EXCHANGE_IDENTIFIER_SQL as the pg driver returns it. */
export interface ExchangeIdentifierRowDSQL extends LinkedIdentifierDSQL {
  exchanged_id: string;
  exchanged_service: string;
  attribute_id: string | null;
  attribute_name: string | null;
  attribute_value: string | null;
  attribute_data_key: string | null;
  attribute_created_at: Date | string | null;
}

/** A link in the caller's group that reaches the target service. */
export interface ExchangedIdentifier<TAttribute = IdentifierAttribute> extends LinkedIdentifier {
  /** The identifier in the target service, whichever side of the link it is on. */
  exchangedId: string;
  exchangedService: string;
  /** In attribute name order; empty when the link has none. */
  attributes: TAttribute[];
}

export interface ExchangeIdentifierParams {
  service: string;
  serviceId: string;
  linkedService: string;
}

/**
 * Folds the one-row-per-attribute result into one DTO per link, keeping the
 * query's order (newest link first, attributes by name).
 */
export const toExchangedIdentifiers = (
  rows: readonly ExchangeIdentifierRowDSQL[],
): ExchangedIdentifier[] => {
  const byId = new Map<string, ExchangedIdentifier>();
  for (const row of rows) {
    let link = byId.get(row.id);
    if (!link) {
      link = {
        ...toLinkedIdentifier(row),
        exchangedId: row.exchanged_id,
        exchangedService: row.exchanged_service,
        attributes: [],
      };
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

/** Runs the exchange query. An empty result means no group or no link to the target. */
export const findExchangedIdentifiers = async (
  db: Queryable,
  { service, serviceId, linkedService }: ExchangeIdentifierParams,
): Promise<ExchangedIdentifier[]> => {
  const { rows } = await db.query(EXCHANGE_IDENTIFIER_SQL, [service, serviceId, linkedService]);
  return toExchangedIdentifiers(rows as unknown as ExchangeIdentifierRowDSQL[]);
};

/**
 * The one identity a caller's links resolve to in the target service. Built
 * from every link that resolves to it, so it carries no link's own id or
 * scope.
 */
export interface ResolvedIdentifier<TAttribute = IdentifierAttribute> {
  /** The identifier in the target service. */
  exchangedId: string;
  /** When the newest of its links was made. ISO 8601, UTC. */
  createdAt: string;
  /** From all its links, by name; the newest link's wins a shared name. */
  attributes: TAttribute[];
}

/** The distinct identifiers the links resolve to, in query order (newest first). */
export const exchangedIds = (links: readonly ExchangedIdentifier[]): string[] => [
  ...new Set(links.map(({ exchangedId }) => exchangedId)),
];

/**
 * Merges links that all resolve to one identifier (several can, e.g. App ->
 * DVLA and DVLA -> App) into that identity. `links` are newest first, as the
 * query returns them. Throws if they resolve to none or to several: the
 * caller decides what that means.
 */
export const toResolvedIdentifier = (links: readonly ExchangedIdentifier[]): ResolvedIdentifier => {
  const [newest] = links;
  if (!newest || exchangedIds(links).length !== 1) {
    throw new Error(`Expected links to one identifier, got ${exchangedIds(links).length}`);
  }
  const attributes = new Map<string, IdentifierAttribute>();
  for (const link of links) {
    for (const attribute of link.attributes) {
      if (!attributes.has(attribute.name)) {
        attributes.set(attribute.name, attribute);
      }
    }
  }
  return {
    exchangedId: newest.exchangedId,
    createdAt: newest.createdAt,
    attributes: [...attributes.values()].toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    ),
  };
};
