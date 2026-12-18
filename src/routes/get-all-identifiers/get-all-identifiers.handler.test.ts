import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { apiErrorResponse } from '../../handlers/errors.js';
import type * as DsqlClientsModule from '../../db/dsql-clients.js';
import { getAllIdentifiersSuccessResponse } from './get-all-identifiers.route.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const DVLA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const HMRC_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const IDX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LINK_ID_1 = '0f0e0d0c-0b0a-4909-8807-060504030201';
const LINK_ID_2 = '1f0e0d0c-0b0a-4909-8807-060504030201';

// The handler builds its pools at import, so env vars and pool factory must be
// in place first.
const db = vi.hoisted(() => {
  process.env['CLUSTER_ENDPOINT'] = 'cluster.dsql.eu-west-2.on.aws';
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

const { handler } = await import('./get-all-identifiers.handler.js');

const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

const event = (
  pathParameters: Record<string, string> | null,
  queryStringParameters: Record<string, string> | null = null,
) =>
  ({
    body: null,
    pathParameters,
    queryStringParameters,
    requestContext: { requestId: 'request-1' },
  }) as unknown as APIGatewayProxyEvent;

const body = (result: { body: string }) => JSON.parse(result.body) as unknown;

/** A stored App <-> DVLA link row, as the get-all-identifiers query returns it. */
const linkRow = (overrides: Record<string, unknown> = {}) => ({
  id: LINK_ID_1,
  service: 'App',
  service_id: APP_ID,
  linked_service: 'DVLA',
  linked_service_id: DVLA_ID,
  scope: null,
  scope_id: null,
  idx_id: IDX_ID,
  created_at: new Date('2026-11-26T12:00:00Z'),
  ttl: null,
  ...overrides,
});

beforeEach(() => {
  db.statements.length = 0;
  db.state.rows = [];
  db.state.error = undefined;
  db.release.mockClear();
  db.pool.connect.mockClear();
});

describe('getAllIdentifiers handler', () => {
  test('creates only a read client, bound to the cluster endpoint', () => {
    expect(db.createDsqlClients).toHaveBeenCalledWith(['read'], {
      host: 'cluster.dsql.eu-west-2.on.aws',
    });
  });

  test('rejects an empty serviceId without touching the database', async () => {
    const result = await handler(event({ service: 'App', serviceId: '' }), lambdaContext);

    expect(result.statusCode).toBe(400);
    expect(apiErrorResponse.parse(body(result))).toEqual({
      code: 'BAD_REQUEST',
      message: 'Invalid request',
      details: ['serviceId: serviceId is required'],
      requestId: 'request-1',
    });
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test('rejects missing path parameters', async () => {
    const result = await handler(event(null), lambdaContext);

    expect(result.statusCode).toBe(400);
  });

  test('returns 404 when there is no idx_id group, after rolling back', async () => {
    const result = await handler(event({ service: 'App', serviceId: APP_ID }), lambdaContext);

    expect(result.statusCode).toBe(404);
    expect(apiErrorResponse.parse(body(result))).toEqual({
      code: 'NOT_FOUND',
      message: `No linked identifiers found for App identifier ${APP_ID}`,
      requestId: 'request-1',
    });
    expect(db.statements.map(({ sql }) => sql.trim().split(/\s/)[0])).toEqual([
      'BEGIN',
      'WITH',
      'ROLLBACK',
    ]);
    expect(db.release).toHaveBeenCalledOnce();
  });

  test('returns unscoped linked identifiers when no scope is given', async () => {
    db.state.rows = [linkRow()];

    const result = await handler(event({ service: 'App', serviceId: APP_ID }), lambdaContext);

    expect(result.statusCode).toBe(200);
    expect(db.statements[1]?.params).toEqual(['App', APP_ID, null, null]);
    expect(db.statements.at(-1)?.sql).toBe('COMMIT');
    expect(getAllIdentifiersSuccessResponse.parse(body(result))).toEqual({
      service: 'App',
      serviceId: APP_ID,
      linkedIdentifiers: [
        {
          service: 'App',
          serviceId: APP_ID,
          linkedService: 'DVLA',
          linkedServiceId: DVLA_ID,
          createdAt: '2026-11-26T12:00:00.000Z',
        },
      ],
    });
  });

  test('returns scoped linked identifiers and includes scope in items', async () => {
    db.state.rows = [linkRow({ scope: 'driving', scope_id: null })];

    const result = await handler(
      event({ service: 'App', serviceId: APP_ID }, { scope: 'driving' }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(200);
    expect(db.statements[1]?.params).toEqual(['App', APP_ID, 'driving', null]);
    expect(getAllIdentifiersSuccessResponse.parse(body(result))).toEqual({
      service: 'App',
      serviceId: APP_ID,
      linkedIdentifiers: [
        {
          service: 'App',
          serviceId: APP_ID,
          linkedService: 'DVLA',
          linkedServiceId: DVLA_ID,
          scope: 'driving',
          createdAt: '2026-11-26T12:00:00.000Z',
        },
      ],
    });
  });

  test('includes scopeId in items when scope and scopeId are requested', async () => {
    db.state.rows = [linkRow({ scope: 'driving', scope_id: 'scope-1' })];

    const result = await handler(
      event({ service: 'App', serviceId: APP_ID }, { scope: 'driving', scopeId: 'scope-1' }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(200);
    expect(db.statements[1]?.params).toEqual(['App', APP_ID, 'driving', 'scope-1']);
    expect(body(result)).toMatchObject({
      linkedIdentifiers: [{ scope: 'driving', scopeId: 'scope-1' }],
    });
  });

  test('rejects scopeId without scope', async () => {
    const result = await handler(
      event({ service: 'App', serviceId: APP_ID }, { scopeId: 'scope-1' }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(400);
    expect(apiErrorResponse.parse(body(result))).toMatchObject({
      code: 'BAD_REQUEST',
      details: ['scopeId: scopeId requires scope'],
    });
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test('returns multiple linked identifiers across different services', async () => {
    db.state.rows = [
      linkRow(),
      linkRow({
        id: LINK_ID_2,
        linked_service: 'HMRC',
        linked_service_id: HMRC_ID,
        created_at: new Date('2026-11-25T12:00:00Z'),
      }),
    ];

    const result = await handler(event({ service: 'App', serviceId: APP_ID }), lambdaContext);

    expect(result.statusCode).toBe(200);
    const parsed = getAllIdentifiersSuccessResponse.parse(body(result));
    expect(parsed.linkedIdentifiers).toHaveLength(2);
    expect(parsed.linkedIdentifiers[0]?.linkedService).toBe('DVLA');
    expect(parsed.linkedIdentifiers[1]?.linkedService).toBe('HMRC');
  });

  test('returns a generic 500 when the query fails', async () => {
    db.state.error = Object.assign(new Error('permission denied for table linked_identifiers'), {
      code: '42501',
    });

    const result = await handler(event({ service: 'App', serviceId: APP_ID }), lambdaContext);

    expect(result.statusCode).toBe(500);
    expect(apiErrorResponse.parse(body(result))).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
    expect(result.body).not.toContain('permission');
  });
});
