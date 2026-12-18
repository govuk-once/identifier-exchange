import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { apiErrorResponse } from '../../handlers/errors.js';
import type * as DsqlClientsModule from '../../db/dsql-clients.js';
import { IdentifierAttributeDto } from '../../db/identifier-attributes/identifier-attribute.js';
import { getLinkedIdentifierSuccessResponse } from './get-linked-identifier.route.js';

const KEY_ARN = 'arn:aws:kms:eu-west-2:123456789012:key/11111111-2222-3333-4444-555555555555';
const APP_ID = '11111111-1111-4111-8111-111111111111';
const DVLA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const IDX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LINK_ID = '0f0e0d0c-0b0a-4909-8807-060504030201';
const OTHER_LINK_ID = '3f0e0d0c-0b0a-4909-8807-060504030201';
const ATTRIBUTE_ID = '2f0e0d0c-0b0a-4909-8807-060504030201';

// The handler builds its pools and KMS client at import, so the environment
// and the pool factory have to be in place first.
const db = vi.hoisted(() => {
  process.env['CLUSTER_ENDPOINT'] = 'cluster.dsql.eu-west-2.on.aws';
  process.env['DATA_ENCRYPTION_KEY_ARN'] =
    'arn:aws:kms:eu-west-2:123456789012:key/11111111-2222-3333-4444-555555555555';
  const statements: { sql: string; params?: unknown[] | undefined }[] = [];
  const state = { rows: [] as Record<string, unknown>[], error: undefined as Error | undefined };
  const release = vi.fn();
  const connection = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      statements.push({ sql, params });
      if (sql.includes('SELECT') && state.error) throw state.error;
      return { rows: sql.includes('SELECT') ? state.rows : [] };
    }),
    release,
  };
  const pool = { query: vi.fn(), connect: vi.fn(async () => connection) };
  return {
    statements,
    state,
    release,
    pool,
    createDsqlClients: vi.fn(() => ({ readClient: pool })),
  };
});

vi.mock('../../db/dsql-clients.js', async (importOriginal) => ({
  ...(await importOriginal<typeof DsqlClientsModule>()),
  createDsqlClients: db.createDsqlClients,
}));

// Stands in for KMS: Decrypt returns the data key only for the same KeyId and
// encryption context.
const wrapped = new Map<string, { key: Buffer; keyId: string; context: unknown }>();
const kmsSend = vi.spyOn(KMSClient.prototype, 'send').mockImplementation((async (
  command: unknown,
) => {
  if (command instanceof GenerateDataKeyCommand) {
    const key = randomBytes(32);
    const blob = randomUUID();
    wrapped.set(blob, {
      key,
      keyId: command.input.KeyId ?? '',
      context: command.input.EncryptionContext,
    });
    return { Plaintext: new Uint8Array(key), CiphertextBlob: Buffer.from(blob) };
  }
  if (command instanceof DecryptCommand) {
    const entry = wrapped.get(Buffer.from(command.input.CiphertextBlob ?? []).toString());
    if (
      !entry ||
      entry.keyId !== command.input.KeyId ||
      !isDeepStrictEqual(entry.context, command.input.EncryptionContext)
    ) {
      throw new Error('InvalidCiphertextException');
    }
    return { Plaintext: new Uint8Array(entry.key) };
  }
  throw new Error('unexpected command');
}) as never);

const encryptor = new IdentifierAttributeDto({ kms: new KMSClient({}), keyId: KEY_ARN });

const { handler } = await import('./get-linked-identifier.handler.js');

const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

const event = (pathParameters: Record<string, string> | null) =>
  ({
    body: null,
    pathParameters,
    queryStringParameters: null,
    requestContext: { requestId: 'request-1' },
  }) as unknown as APIGatewayProxyEvent;

const params = {
  service: 'App',
  serviceId: APP_ID,
  linkedService: 'DVLA',
  linkedServiceId: DVLA_ID,
};

const body = (result: { body: string }) => JSON.parse(result.body) as unknown;

const linkRow = (overrides?: Record<string, unknown>) => ({
  id: LINK_ID,
  service: 'App',
  service_id: APP_ID,
  linked_service: 'DVLA',
  linked_service_id: DVLA_ID,
  scope: null,
  scope_id: null,
  idx_id: IDX_ID,
  created_at: new Date('2026-11-26T12:00:00Z'),
  ttl: null,
  attribute_id: null,
  attribute_name: null,
  attribute_value: null,
  attribute_data_key: null,
  attribute_created_at: null,
  ...overrides,
});

beforeEach(() => {
  db.statements.length = 0;
  db.state.rows = [];
  db.state.error = undefined;
  db.release.mockClear();
  db.pool.connect.mockClear();
  kmsSend.mockClear();
});

describe('getLinkedIdentifier handler', () => {
  test('creates only a read client, bound to the cluster endpoint', () => {
    expect(db.createDsqlClients).toHaveBeenCalledWith(['read'], {
      host: 'cluster.dsql.eu-west-2.on.aws',
    });
  });

  test('rejects an empty linkedServiceId without touching the database', async () => {
    const result = await handler(event({ ...params, linkedServiceId: '' }), lambdaContext);

    expect(result.statusCode).toBe(400);
    expect(apiErrorResponse.parse(body(result))).toEqual({
      code: 'BAD_REQUEST',
      message: 'Invalid request',
      details: ['linkedServiceId: linkedServiceId is required'],
      requestId: 'request-1',
    });
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test('rejects missing path parameters', async () => {
    const result = await handler(event(null), lambdaContext);

    expect(result.statusCode).toBe(400);
  });

  test('returns 404 when the identifiers are not linked, after rolling back', async () => {
    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(404);
    expect(apiErrorResponse.parse(body(result))).toEqual({
      code: 'NOT_FOUND',
      message: `App identifier ${APP_ID} is not linked to DVLA identifier ${DVLA_ID}`,
      requestId: 'request-1',
    });
    expect(db.statements.map(({ sql }) => sql.trim().split(/\s/)[0])).toEqual([
      'BEGIN',
      'WITH',
      'ROLLBACK',
    ]);
    expect(db.release).toHaveBeenCalledOnce();
  });

  test('returns 200 with the link, binding the path parameters in order', async () => {
    db.state.rows = [linkRow()];

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(200);
    expect(db.statements[1]?.params).toEqual(['App', APP_ID, 'DVLA', DVLA_ID]);
    expect(db.statements.at(-1)?.sql).toBe('COMMIT');
    expect(getLinkedIdentifierSuccessResponse.parse(body(result))).toEqual({
      id: LINK_ID,
      service: 'App',
      serviceId: APP_ID,
      linkedService: 'DVLA',
      linkedServiceId: DVLA_ID,
      scope: null,
      scopeId: null,
      idxId: IDX_ID,
      createdAt: '2026-11-26T12:00:00.000Z',
      ttl: null,
      attributes: [],
    });
    expect(kmsSend).not.toHaveBeenCalled();
  });

  test('returns the link with its decrypted attributes, without ciphertext or data keys', async () => {
    const licence = await encryptor.encryptValue(LINK_ID, 'drivingLicence', 'ELLIS801234AB9CD');
    db.state.rows = [
      linkRow({
        attribute_id: ATTRIBUTE_ID,
        attribute_name: 'drivingLicence',
        attribute_value: licence.value,
        attribute_data_key: licence.dataKey,
        attribute_created_at: new Date('2026-11-26T12:30:00Z'),
      }),
    ];

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(200);
    expect(getLinkedIdentifierSuccessResponse.parse(body(result)).attributes).toEqual([
      { name: 'drivingLicence', value: 'ELLIS801234AB9CD', createdAt: '2026-11-26T12:30:00.000Z' },
    ]);
    for (const secret of [licence.value, licence.dataKey, ATTRIBUTE_ID]) {
      expect(result.body).not.toContain(secret);
    }
  });

  test('finds the link when it was stored the other way round', async () => {
    db.state.rows = [
      linkRow({
        service: 'DVLA',
        service_id: DVLA_ID,
        linked_service: 'App',
        linked_service_id: APP_ID,
      }),
    ];

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(200);
    expect(getLinkedIdentifierSuccessResponse.parse(body(result))).toMatchObject({
      id: LINK_ID,
      service: 'DVLA',
      linkedService: 'App',
    });
  });

  test('returns only the newest link if more than one matches, decrypting only its attributes', async () => {
    const older = await encryptor.encryptValue(LINK_ID, 'drivingLicence', 'OLD');
    db.state.rows = [
      linkRow({ id: OTHER_LINK_ID, created_at: new Date('2026-11-27T12:00:00Z') }),
      linkRow({
        attribute_id: ATTRIBUTE_ID,
        attribute_name: 'drivingLicence',
        attribute_value: older.value,
        attribute_data_key: older.dataKey,
        attribute_created_at: new Date('2026-11-26T12:30:00Z'),
      }),
    ];
    kmsSend.mockClear();

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(200);
    expect(getLinkedIdentifierSuccessResponse.parse(body(result))).toMatchObject({
      id: OTHER_LINK_ID,
      createdAt: '2026-11-27T12:00:00.000Z',
      attributes: [],
    });
    expect(result.body).not.toContain(LINK_ID);
    expect(kmsSend).not.toHaveBeenCalled();
  });

  test('returns a generic 500 when an attribute fails to decrypt', async () => {
    db.state.rows = [
      linkRow({
        attribute_id: ATTRIBUTE_ID,
        attribute_name: 'drivingLicence',
        attribute_value: randomBytes(40).toString('base64'),
        attribute_data_key: Buffer.from('unknown-key').toString('base64'),
        attribute_created_at: new Date('2026-11-26T12:30:00Z'),
      }),
    ];

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(500);
    expect(apiErrorResponse.parse(body(result))).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
    expect(result.body).not.toContain('Ciphertext');
  });

  test('returns a generic 500 when the query fails', async () => {
    db.state.error = Object.assign(new Error('permission denied for table linked_identifiers'), {
      code: '42501',
    });

    const result = await handler(event(params), lambdaContext);

    expect(result.statusCode).toBe(500);
    expect(apiErrorResponse.parse(body(result))).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
    expect(result.body).not.toContain('permission');
  });
});
