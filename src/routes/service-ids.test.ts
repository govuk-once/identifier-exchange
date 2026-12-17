import { describe, expect, test } from 'vitest';
import {
  exchangeIdentifierPathParams,
  exchangeIdentifierSuccessResponse,
} from './exchange-identifier/exchange-identifier.route.js';
import {
  linkedIdentifierResponse,
  linkIdentifierRequestBody,
} from './link-identifier/link-identifier.route.js';
import {
  unlinkIdentifierPathParams,
  unlinkIdentifierQueryParams,
} from './unlink-identifier/unlink-identifier.route.js';

// Service identifiers are TEXT (20261203171249_change_service_ids_to_text):
// a service's own ids need not be UUIDs.
const SERVICE_ID = 'AB123456C';
const LINKED_SERVICE_ID = 'driver-0042';
const ROW_ID = '00000000-0000-4000-8000-000000000001';

describe('service ids', () => {
  test('requests accept service ids that are not UUIDs', () => {
    expect(
      linkIdentifierRequestBody.safeParse({
        service: 'HMRC',
        serviceId: SERVICE_ID,
        linkedService: 'DVLA',
        linkedServiceId: LINKED_SERVICE_ID,
      }).success,
    ).toBe(true);
    expect(
      exchangeIdentifierPathParams.safeParse({
        service: 'HMRC',
        serviceId: SERVICE_ID,
        linkedService: 'DVLA',
      }).success,
    ).toBe(true);
    expect(
      unlinkIdentifierPathParams.safeParse({
        service: 'HMRC',
        serviceId: SERVICE_ID,
        linkedService: 'DVLA',
      }).success,
    ).toBe(true);
    expect(
      unlinkIdentifierQueryParams.safeParse({ linkedServiceId: LINKED_SERVICE_ID }).success,
    ).toBe(true);
  });

  test('responses allow service ids that are not UUIDs', () => {
    const link = {
      id: ROW_ID,
      service: 'HMRC',
      serviceId: SERVICE_ID,
      linkedService: 'DVLA',
      linkedServiceId: LINKED_SERVICE_ID,
      scope: null,
      scopeId: null,
      idxId: ROW_ID,
      createdAt: '2026-12-03T17:12:49.000Z',
      ttl: null,
    };

    expect(linkedIdentifierResponse.safeParse(link).success).toBe(true);
    expect(
      exchangeIdentifierSuccessResponse.safeParse({
        service: 'HMRC',
        serviceId: SERVICE_ID,
        linkedService: 'DVLA',
        exchangedId: LINKED_SERVICE_ID,
        exchangedService: 'DVLA',
        createdAt: link.createdAt,
        attributes: [],
      }).success,
    ).toBe(true);
  });
});
