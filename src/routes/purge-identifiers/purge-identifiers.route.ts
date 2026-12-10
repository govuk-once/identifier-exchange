import { z } from 'zod';
import { apiErrorResponse } from '../../api/errors.js';
import { IDX_SERVICE } from '../../db/linked-identifiers/linked-identifier.js';
import { defineRoute } from './../define-route.js';

const notIdx = (field: string) =>
  z
    .string()
    .min(1)
    .refine((value) => value !== IDX_SERVICE, {
      message: `${field} cannot be ${IDX_SERVICE}: anchors cannot be unlinked`,
    });

// 1. Input validation schemas
export const purgeIdentifiersPathParams = z.object({
  service: notIdx('service'),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
});

export const purgeIdentifiersSuccessResponse = z.object({
  /** Always true: no matching link exists after the call. */
  purged: z.literal(true),
});

export type PurgeIdentifiersResponse = z.infer<typeof purgeIdentifiersSuccessResponse>;

export const purgeIdentifiersRoute = defineRoute({
  operationId: 'purgeIdentifiers',
  method: 'DELETE',
  path: '/purge/{service}/{serviceId}',
  summary: 'Purge all links between identifiers, idempotently',
  handler: {
    entry: 'src/routes/purge-identifier/purge-identifier.handler.ts',
    databaseAccess: 'delete',
  },
  request: {
    params: purgeIdentifiersPathParams,
  },
  responses: {
    200: {
      description: 'The matching links are purged',
      schema: purgeIdentifiersSuccessResponse,
    },
    400: { description: 'Invalid path or query parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication token', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
