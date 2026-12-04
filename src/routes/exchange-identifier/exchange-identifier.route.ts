import { z } from 'zod';
import { apiErrorResponse } from '../../api/errors.js';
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
  id: z.uuid(),
  name: z.string(),
  /** Decrypted. */
  value: z.string(),
  createdAt: z.iso.datetime(),
});

export const exchangedIdentifierResponse = z.object({
  id: z.uuid(),
  service: z.string(),
  serviceId: z.string(),
  linkedService: z.string(),
  linkedServiceId: z.string(),
  scope: z.string().nullable(),
  scopeId: z.string().nullable(),
  idxId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  /** The identifier in the requested linkedService, whichever side of the link it is on. */
  exchangedId: z.string(),
  exchangedService: z.string(),
  attributes: z.array(linkedAttributeResponse),
});

export const exchangeIdentifierSuccessResponse = z.object({
  service: z.string(),
  serviceId: z.string(),
  linkedService: z.string(),
  /** Newest link first. */
  linkedIdentifiers: z.array(exchangedIdentifierResponse).min(1),
});

export type ExchangeIdentifierResponse = z.infer<typeof exchangeIdentifierSuccessResponse>;

// 3. Route
export const exchangeIdentifierRoute = defineRoute({
  operationId: 'exchangeIdentifier',
  method: 'GET',
  path: '/exchange/{service}/{serviceId}/{linkedService}',
  summary: 'Exchange an identifier for its linked identifier(s) in another service',
  handler: {
    entry: 'src/routes/exchange-identifier/exchange-identifier.handler.ts',
    databaseAccess: 'readonly',
  },
  request: {
    params: exchangeIdentifierPathParams,
  },
  responses: {
    200: {
      description: 'Linked identifier(s) in linkedService found in the caller’s idx_id group',
      schema: exchangeIdentifierSuccessResponse,
    },
    400: { description: 'Invalid path parameters', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication credentials', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    404: {
      description: 'The identifier has no idx_id group, or no link to linkedService',
      schema: apiErrorResponse,
    },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
