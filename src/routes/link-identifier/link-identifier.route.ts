import { z } from 'zod';
import { apiErrorResponse } from '../../handlers/errors.js';
import { IDX_SERVICE } from '../../db/linked-identifiers/linked-identifier.js';
import { defineRoute } from './../define-route.js';

// Anchor rows (linked_service 'idx') are only ever created by the link query.
const notIdx = (field: string) =>
  z
    .string()
    .min(1)
    .refine((value) => value !== IDX_SERVICE, {
      message: `${field} cannot be ${IDX_SERVICE}: anchors are created by the API`,
    });

// 1. Input validation schemas
export const linkIdentifierRequestBody = z.object({
  service: notIdx('service'),
  serviceId: z.string().min(1, { message: 'serviceId is required' }),
  linkedService: notIdx('linkedService'),
  linkedServiceId: z.string().min(1, { message: 'linkedServiceId is required' }),
  scope: z.string().min(1).optional(),
  scopeId: z.string().min(1).optional(),
  /**
   * When the link expires (UTC); it is not returned after that. Omitted: a new
   * link never expires, and an existing one keeps the expiry it has.
   */
  ttl: z.iso
    .datetime({ abort: true })
    .refine((value) => Date.parse(value) > Date.now(), { message: 'ttl must be in the future' })
    .optional(),
  /**
   * Saved encrypted in identifier_attributes, one row per key. Strings are
   * stored as they are; objects as JSON.
   */
  attributes: z
    .record(z.string().min(1), z.union([z.string(), z.record(z.string(), z.unknown())]))
    .optional(),
});

export type LinkIdentifierRequest = z.infer<typeof linkIdentifierRequestBody>;

// 2. Output response schemas
export const linkedIdentifierResponse = z.object({
  id: z.uuid(),
  service: z.string(),
  serviceId: z.string(),
  linkedService: z.string(),
  linkedServiceId: z.string(),
  scope: z.string().nullable(),
  scopeId: z.string().nullable(),
  idxId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  /** When the link expires; null means never. */
  ttl: z.iso.datetime().nullable(),
});

// 3. Route
export const linkIdentifierRoute = defineRoute({
  operationId: 'linkIdentifier',
  method: 'PUT',
  path: '/link',
  summary: 'Link two identifiers, idempotently',
  handler: {
    entry: 'src/routes/link-identifier/link-identifier.handler.ts',
    databaseAccess: 'readwrite',
  },
  request: {
    body: linkIdentifierRequestBody,
  },
  responses: {
    200: {
      description: 'The link already existed and had not expired',
      schema: linkedIdentifierResponse,
    },
    201: {
      description: 'The link was created, or had expired and was renewed',
      schema: linkedIdentifierResponse,
    },
    400: { description: 'Invalid request body', schema: apiErrorResponse },
    401: { description: 'Missing or invalid authentication token', schema: apiErrorResponse },
    403: { description: 'Missing or invalid SigV4 signature', schema: apiErrorResponse },
    500: { description: 'Unexpected error', schema: apiErrorResponse },
  },
});
