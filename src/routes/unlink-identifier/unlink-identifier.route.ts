import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { IDX_SERVICE } from '../../db/linked-identifiers/linked-identifier.js';
import { defineRoute } from './../define-route.js';

// idx anchors are never removed by an unlink, even with their last link.
const notIdx = (field: string) =>
  z
    .string()
    .min(1)
    .refine((value) => value !== IDX_SERVICE, {
      message: `${field} cannot be ${IDX_SERVICE}: anchors cannot be unlinked`,
    });

// 1. Input validation schemas
export const unlinkIdentifierPathParams = z.object({
  service: notIdx('service'),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
  linkedService: notIdx('linkedService'),
});

/**
 * Optional narrowing of which links to remove. API Gateway paths cannot have
 * optional segments, so these are query parameters. An omitted one matches
 * any value: without linkedServiceId every link from the identifier to
 * linkedService is removed.
 */
export const unlinkIdentifierQueryParams = z
  .object({
    linkedServiceId: z.string().min(1, { message: 'linkedServiceId is required' }).optional(),
    scope: z.string().min(1).optional(),
    scopeId: z.string().min(1).optional(),
  })
  .refine((query) => query.scopeId === undefined || query.scope !== undefined, {
    message: 'scopeId needs scope',
    path: ['scopeId'],
  });

// 2. Output response schemas
export const unlinkIdentifierSuccessResponse = z.object({
  /** Always true: no matching link exists after the call. */
  unlinked: z.literal(true),
});

export type UnlinkIdentifierResponse = z.infer<typeof unlinkIdentifierSuccessResponse>;

// 3. Route
export const unlinkIdentifierRoute = defineRoute({
  operationId: 'unlinkIdentifier',
  method: 'DELETE',
  path: '/unlink/{service}/{serviceId}/{linkedService}',
  summary: 'Remove links between identifiers, idempotently',
  handler: {
    entry: 'src/routes/unlink-identifier/unlink-identifier.handler.ts',
    databaseAccess: 'delete',
  },
  request: {
    params: unlinkIdentifierPathParams,
    query: unlinkIdentifierQueryParams,
  },
  responses: {
    200: {
      description: 'The matching links are gone, whether this call removed them or not',
      schema: unlinkIdentifierSuccessResponse,
    },
    400: { description: 'Invalid path or query parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication token', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
