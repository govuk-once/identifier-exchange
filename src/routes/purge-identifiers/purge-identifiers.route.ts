import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { ANCHORING_SERVICES } from '../../db/linked-identifiers/linked-identifier.js';
import { defineRoute } from './../define-route.js';

// 1. Input validation schemas
// Only anchoring domains have an idx anchor, and so a group to purge.
export const purgeIdentifiersPathParams = z.object({
  domain: z.enum(ANCHORING_SERVICES, {
    message: `domain must be one of: ${ANCHORING_SERVICES.join(', ')}`,
  }),
  domainId: z.uuid({ message: 'domainId must be a UUID' }),
});

// 2. Output response schemas
export const purgeIdentifiersSuccessResponse = z.object({
  /** Always true: nothing anchored on the identifier exists after the call. */
  purged: z.literal(true),
  /** The purged group's idx_id; null when there was no anchor (nothing to purge). */
  idxId: z.uuid().nullable(),
  /** linked_identifiers rows deleted, the anchor included; 0 on a repeat call. */
  deletedCount: z.number().int().nonnegative(),
});

export type PurgeIdentifiersResponse = z.infer<typeof purgeIdentifiersSuccessResponse>;

// 3. Route
export const purgeIdentifiersRoute = defineRoute({
  operationId: 'purgeIdentifiers',
  method: 'DELETE',
  path: '/purge/{domain}/{domainId}',
  summary: "Purge an anchored identifier's whole group, idempotently",
  handler: {
    entry: 'src/routes/purge-identifiers/purge-identifiers.handler.ts',
    databaseAccess: 'delete',
  },
  request: {
    params: purgeIdentifiersPathParams,
  },
  responses: {
    200: {
      description:
        'The anchor, every link in its group and their attributes are gone, whether this call removed them or not',
      schema: purgeIdentifiersSuccessResponse,
    },
    400: { description: 'Invalid path parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication token', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
