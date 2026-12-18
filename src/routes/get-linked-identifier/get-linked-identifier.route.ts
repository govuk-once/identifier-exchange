import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { linkedAttributeResponse } from '../exchange-identifier/exchange-identifier.route.js';
import { linkedIdentifierResponse } from '../link-identifier/link-identifier.route.js';
import { defineRoute } from '../define-route.js';

// 1. Input validation schemas
export const getLinkedIdentifierPathParams = z.object({
  service: z.string().min(1, { message: 'service is required' }),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
  linkedService: z.string().min(1, { message: 'linkedService is required' }),
  linkedServiceId: z.string().min(1, { message: 'linkedServiceId is required' }),
});

export type GetLinkedIdentifierPathParams = z.infer<typeof getLinkedIdentifierPathParams>;

// 2. Output response schemas
/**
 * The (unexpired) link between the two identifiers (LinkedIdentifierDto),
 * whichever way round it was stored, with its decrypted attributes
 * (LinkedAttributesDTO).
 */
export const getLinkedIdentifierSuccessResponse = linkedIdentifierResponse.extend({
  /** Decrypted, by name; empty when the link has none. */
  attributes: z.array(linkedAttributeResponse),
});

export type GetLinkedIdentifierResponse = z.infer<typeof getLinkedIdentifierSuccessResponse>;

// 3. Route
export const getLinkedIdentifierRoute = defineRoute({
  operationId: 'getLinkedIdentifier',
  method: 'GET',
  path: '/link/{service}/{serviceId}/{linkedService}/{linkedServiceId}',
  summary: 'Check whether two identifiers are linked, and return the link with its attributes',
  handler: {
    entry: 'src/routes/get-linked-identifier/get-linked-identifier.handler.ts',
    databaseAccess: 'readonly',
  },
  request: {
    params: getLinkedIdentifierPathParams,
  },
  responses: {
    200: {
      description: 'The identifiers are linked: the link and its decrypted attributes',
      schema: getLinkedIdentifierSuccessResponse,
    },
    400: { description: 'Invalid path parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication credentials', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    404: {
      description:
        'The identifier has no idx_id group, or no unexpired link to linkedServiceId (ttl passed)',
      schema: apiErrorResponse,
    },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
