import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { defineRoute } from '../define-route.js';

// 1. Input validation schemas
export const exchangeIdentifierPathParams = z.object({
  service: z.string().min(1, { message: 'service is required' }),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
  linkedService: z.string().min(1, { message: 'linkedService is required' }),
});

export type ExchangeIdentifierPathParams = z.infer<typeof exchangeIdentifierPathParams>;

// 2. Output response schemas
export const linkedAttributeResponse = z.object({
  name: z.string(),
  /** Decrypted. */
  value: z.string(),
  createdAt: z.iso.datetime(),
});

/**
 * The single identity serviceId has in linkedService. No row ids or scope:
 * those are IDX's own, and this exchange only follows unscoped links.
 */
export const exchangeIdentifierSuccessResponse = z.object({
  service: z.string(),
  serviceId: z.string(),
  linkedService: z.string(),
  /** The identifier in linkedService, whichever side of the link it was stored on. */
  exchangedId: z.string(),
  /** The service exchangedId belongs to: linkedService. */
  exchangedService: z.string(),
  /** When the newest link to it was made. */
  createdAt: z.iso.datetime(),
  /** By name, from every link to it; the newest link's wins a shared name. */
  attributes: z.array(linkedAttributeResponse),
});

export type ExchangeIdentifierResponse = z.infer<typeof exchangeIdentifierSuccessResponse>;

// 3. Route
export const exchangeIdentifierRoute = defineRoute({
  operationId: 'exchangeIdentifier',
  method: 'GET',
  path: '/exchange/{service}/{serviceId}/{linkedService}',
  summary: 'Exchange an identifier for its one linked identifier in another service',
  handler: {
    entry: 'src/routes/exchange-identifier/exchange-identifier.handler.ts',
    databaseAccess: 'readonly',
  },
  request: {
    params: exchangeIdentifierPathParams,
  },
  responses: {
    200: {
      description: 'The identifier in linkedService linked to the caller (unscoped links only)',
      schema: exchangeIdentifierSuccessResponse,
    },
    400: { description: 'Invalid path parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication credentials', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    404: {
      description: 'The identifier has no idx_id group, or no unexpired link to linkedService',
      schema: apiErrorResponse,
    },
    409: {
      description:
        'MULTIPLE_LINKED_IDENTIFIERS: the identifier is linked to more than one identifier in linkedService',
      schema: apiErrorResponse,
    },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
