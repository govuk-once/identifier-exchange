import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { defineRoute } from '../define-route.js';

// 1. Input validation schemas
export const getAllIdentifiersPathParams = z.object({
  service: z.string().min(1, { message: 'service is required' }),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
});

export type GetAllIdentifiersPathParams = z.infer<typeof getAllIdentifiersPathParams>;

export const getAllIdentifiersQueryParams = z
  .object({
    scope: z.string().min(1).optional(),
    scopeId: z.string().min(1).optional(),
  })
  .refine((q) => !(q.scopeId && !q.scope), {
    message: 'scopeId requires scope',
    path: ['scopeId'],
  });

export type GetAllIdentifiersQueryParams = z.infer<typeof getAllIdentifiersQueryParams>;

// 2. Output response schemas
export const getAllIdentifiersItemResponse = z.object({
  service: z.string(),
  serviceId: z.string(),
  linkedService: z.string(),
  linkedServiceId: z.string(),
  /** Present only when a scope was requested. */
  scope: z.string().optional(),
  /** Present only when a scopeId was requested. */
  scopeId: z.string().optional(),
  createdAt: z.iso.datetime(),
});

export const getAllIdentifiersSuccessResponse = z.object({
  service: z.string(),
  serviceId: z.string(),
  linkedIdentifiers: z.array(getAllIdentifiersItemResponse).min(1),
});

export type GetAllIdentifiersResponse = z.infer<typeof getAllIdentifiersSuccessResponse>;

// 3. Route
export const getAllIdentifiersRoute = defineRoute({
  operationId: 'getAllIdentifiers',
  method: 'GET',
  path: '/identities/{service}/{serviceId}',
  summary: 'Get all linked identifiers for an identifier',
  handler: {
    entry: 'src/routes/get-all-identifiers/get-all-identifiers.handler.ts',
    databaseAccess: 'readonly',
  },
  request: {
    params: getAllIdentifiersPathParams,
    query: getAllIdentifiersQueryParams,
  },
  responses: {
    200: {
      description: "All linked identifiers in the caller's idx_id group",
      schema: getAllIdentifiersSuccessResponse,
    },
    400: { description: 'Invalid path or query parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication credentials', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    404: { description: 'The identifier has no idx_id group', schema: apiErrorResponse },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
