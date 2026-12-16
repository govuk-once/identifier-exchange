import { describe, expect, test } from 'vitest';
import { parseConsumers } from './consumer-config.js';

const OPERATION_IDS = ['getThing', 'createThing'];
const reader = { arn: 'arn:aws:iam::210987654321:role/reader', endpoints: ['getThing'] };
const writer = {
  arn: 'arn:aws:iam::210987654321:role/path/writer',
  endpoints: ['createThing', 'getThing'],
};
const partner = {
  accountId: '210987654321',
  externalId: 'external-id',
  vpcEndpointId: 'vpce-0123456789abcdef0',
  principals: { reader, writer },
};

const parse = (value: unknown) => parseConsumers(JSON.stringify(value), OPERATION_IDS);
const parsePartner = (overrides: object) => parse({ partner: { ...partner, ...overrides } });

describe('parseConsumers', () => {
  test('accepts consumers', () => {
    expect(parse({ partner })).toEqual({ partner });
  });

  test('accepts no consumers', () => {
    expect(parse({})).toEqual({});
  });

  test('rejects invalid JSON without quoting it', () => {
    expect(() => parseConsumers('{sensitive', OPERATION_IDS)).toThrow(
      /^Invalid consumers: not valid JSON$/,
    );
  });

  test.each([[[]], ['text'], [null]])('rejects %j', (value) => {
    expect(() => parse(value)).toThrow('Invalid consumers:\n  (root)');
  });

  test.each([
    ['accountId', '12345'],
    ['externalId', 'has spaces'],
    ['vpcEndpointId', 'vpc-0123'],
  ])('rejects %s=%s without repeating the value', (key, value) => {
    const attempt = () => parsePartner({ [key]: value });

    expect(attempt).toThrow(`partner.${key}: must be`);
    expect(attempt).not.toThrow(value);
  });

  test.each([
    'arn:aws:iam::210987654321:root',
    'arn:aws:iam::210987654321:role/*',
    'arn:aws:sts::210987654321:assumed-role/reader/session',
    '*',
  ])('rejects principal %s', (arn) => {
    expect(() => parsePartner({ principals: { reader: { ...reader, arn } } })).toThrow(
      'partner.principals.reader.arn: must be the ARN of a specific IAM role or user',
    );
  });

  describe('with allowAccountPrincipals (development)', () => {
    const ROOT = 'arn:aws:iam::210987654321:root';
    const parseDev = (principals: object) =>
      parseConsumers(JSON.stringify({ partner: { ...partner, principals } }), OPERATION_IDS, {
        allowAccountPrincipals: true,
      });

    test('accepts the account root for every principal', () => {
      const principals = { reader: { ...reader, arn: ROOT }, writer: { ...writer, arn: ROOT } };

      expect(parseDev(principals)['partner']?.principals).toEqual(principals);
    });

    test('still accepts specific roles', () => {
      expect(parseDev({ reader, writer })['partner']?.principals).toEqual({ reader, writer });
    });

    test("rejects another account's root", () => {
      const arn = 'arn:aws:iam::999999999999:root';

      expect(() => parseDev({ reader: { ...reader, arn } })).toThrow(
        'partner.principals.reader.arn: must be in the account in accountId',
      );
    });

    test.each(['arn:aws:iam::210987654321:role/*', '*'])('still rejects principal %s', (arn) => {
      expect(() => parseDev({ reader: { ...reader, arn } })).toThrow(
        'partner.principals.reader.arn: must be the ARN of a specific IAM role or user, or an account root',
      );
    });

    test('still rejects one role listed twice', () => {
      expect(() => parseDev({ reader, writer: { ...writer, arn: reader.arn } })).toThrow(
        'partner.principals.writer.arn: is already another principal',
      );
    });
  });

  test('rejects a principal in another account', () => {
    const arn = 'arn:aws:iam::999999999999:role/reader';

    expect(() => parsePartner({ principals: { reader: { ...reader, arn } } })).toThrow(
      'partner.principals.reader.arn: must be in the account in accountId',
    );
  });

  test('rejects one principal listed twice, which would combine their access', () => {
    const principals = { reader, writer: { ...writer, arn: reader.arn } };

    expect(() => parsePartner({ principals })).toThrow(
      'partner.principals.writer.arn: is already another principal',
    );
  });

  test('rejects an endpoint that is not a route', () => {
    const principals = { reader: { ...reader, endpoints: ['getNothing'] } };

    expect(() => parsePartner({ principals })).toThrow(
      'partner.principals.reader.endpoints.0: must be a route operationId',
    );
  });

  test('rejects a principal with no endpoints, and a consumer with no principals', () => {
    expect(() => parsePartner({ principals: { reader: { ...reader, endpoints: [] } } })).toThrow(
      'must list at least one endpoint',
    );
    expect(() => parsePartner({ principals: {} })).toThrow('must list at least one principal');
  });

  test('rejects missing and unknown keys', () => {
    expect(() => parsePartner({ externalId: undefined })).toThrow('partner.externalId');
    expect(() => parsePartner({ externalID: 'typo' })).toThrow('externalID');
  });

  test('rejects names that cannot be used in resource names', () => {
    expect(() => parse({ Partner_1: partner })).toThrow('Partner_1');
    expect(() => parsePartner({ principals: { Reader_1: reader } })).toThrow('Reader_1');
  });
});
