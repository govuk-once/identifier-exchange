import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { apiErrorResponse } from '../../handlers/errors.js';
import type * as DsqlClientsModule from '../../db/dsql-clients.js';
import type * as ObservabilityModule from '../../handlers/observability.js';
import type { LinkRow } from '../../db/unlink-identifiers/unlink-identifier.testing.js';
import { purgeIdentifiersSuccessResponse } from './purge-identifiers.route.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const IDX_ID = '22222222-2222-4222-8222-222222222222';
const DVLA_ID = '33333333-3333-4333-8333-333333333333';

// The handler builds its pool at import, so the environment and the pool
// factory have to be in place first.
const setCorrelation = vi.hoisted(() => vi.fn());

const db = vi.hoisted(async () => {
  process.env['CLUSTER_ENDPOINT'] = 'cluster.dsql.eu-west-2.on.aws';
  const { FakePurgeStore } =
    await import('../../db/purge-identifiers/purge-identifiers.testing.js');
  const holder = { store: new FakePurgeStore() };
  // A stable pool whose calls go to the current store.
  const pool = {
    query: (sql: string, params?: unknown[]) => holder.store.pool.query(sql, params),
    connect: vi.fn(() => holder.store.pool.connect()),
  };
  return { holder, pool, createDsqlClients: vi.fn(() => ({ deleteClient: pool })) };
});

vi.mock('../../db/dsql-clients.js', async (importOriginal) => ({
  ...(await importOriginal<typeof DsqlClientsModule>()),
  createDsqlClients: (await db).createDsqlClients,
}));

vi.mock('../../handlers/observability.js', async (importOriginal) => ({
  ...(await importOriginal<typeof ObservabilityModule>()),
  createPowertoolsTelemetryAdapter: vi.fn(() => ({ setCorrelation, recordError: vi.fn() })),
}));

const { handler } = await import('./purge-identifiers.handler.js');
const { FakePurgeStore } = await import('../../db/purge-identifiers/purge-identifiers.testing.js');
const { pgError } = await import('../../db/unlink-identifiers/unlink-identifier.testing.js');
const { holder, pool, createDsqlClients } = await db;

const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

const event = (pathParameters: Record<string, string> | null) =>
  ({
    body: null,
    pathParameters,
    queryStringParameters: null,
    requestContext: { requestId: 'request-1' },
  }) as unknown as APIGatewayProxyEvent;

const path = { domain: 'app', domainId: APP_ID };
const body = (result: { body: string }) => JSON.parse(result.body) as unknown;

const row = (id: string, fields: Partial<LinkRow> = {}): LinkRow => ({
  id,
  service: 'app',
  service_id: APP_ID,
  linked_service: 'dvla',
  linked_service_id: DVLA_ID,
  scope: null,
  scope_id: null,
  idx_id: IDX_ID,
  ...fields,
});
const anchor = row('anchor', { linked_service: 'idx', linked_service_id: IDX_ID, idx_id: null });
const dvla = row('dvla-link');
const hmrc = row('hmrc-link', { linked_service: 'hmrc', linked_service_id: 'AB123456C' });

const store = () => holder.store;
const purged = (deletedCount: number) => ({ purged: true, idxId: IDX_ID, deletedCount });
const nothingPurged = { purged: true, idxId: null, deletedCount: 0 };

beforeEach(() => {
  holder.store = new FakePurgeStore();
  pool.connect.mockClear();
  setCorrelation.mockClear();
});

describe('purgeIdentifiers handler', () => {
  test('creates only a delete client, bound to the cluster endpoint', () => {
    expect(createDsqlClients).toHaveBeenCalledWith(['delete'], {
      host: 'cluster.dsql.eu-west-2.on.aws',
    });
  });

  describe('success', () => {
    test('purges the anchor, its linked identifiers and their attributes', async () => {
      store().links = [anchor, dvla, hmrc];
      store().attributes = [
        { id: 'a1', linked_identifier_id: 'dvla-link', name: 'licence' },
        { id: 'a2', linked_identifier_id: 'hmrc-link', name: 'utr' },
      ];

      const result = await handler(event(path), lambdaContext);

      expect(result.statusCode).toBe(200);
      expect(result.headers).toEqual({ 'Content-Type': 'application/json' });
      expect(purgeIdentifiersSuccessResponse.parse(body(result))).toEqual(purged(3));
      expect(store().links).toEqual([]);
      expect(store().attributes).toEqual([]);
      expect(setCorrelation).toHaveBeenCalledWith(
        { requestId: 'request-1' },
        { anchorFound: true, deletedCount: 3 },
      );
    });

    test('returns 200 with a null idxId when there is no anchor', async () => {
      store().links = [row('dvla-only', { service: 'dvla', idx_id: null })];

      const result = await handler(event(path), lambdaContext);

      expect(result.statusCode).toBe(200);
      expect(purgeIdentifiersSuccessResponse.parse(body(result))).toEqual(nothingPurged);
      expect(store().links).toHaveLength(1);
      expect(store().statementNames().at(-1)).toBe('COMMIT');
      expect(setCorrelation).toHaveBeenCalledWith(
        { requestId: 'request-1' },
        { anchorFound: false, deletedCount: 0 },
      );
    });

    test('a repeated request gets 200 with nothing deleted', async () => {
      store().links = [anchor, dvla];

      const first = await handler(event(path), lambdaContext);
      const second = await handler(event(path), lambdaContext);

      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect(body(first)).toEqual(purged(2));
      expect(body(second)).toEqual(nothingPurged);
    });

    test('accepts web as the domain', async () => {
      const result = await handler(event({ ...path, domain: 'web' }), lambdaContext);

      expect(result.statusCode).toBe(200);
      expect(body(result)).toEqual(nothingPurged);
    });
  });

  describe('validation', () => {
    test.each([
      [{ ...path, domain: 'dvla' }, 'domain: domain must be one of: app, web'],
      [{ ...path, domain: 'idx' }, 'domain: domain must be one of: app, web'],
      [{ ...path, domain: 'APP' }, 'domain: domain must be one of: app, web'],
      [{ ...path, domainId: 'AB123456C' }, 'domainId: domainId must be a UUID'], // pragma: allowlist secret
      [{ ...path, domainId: '' }, 'domainId: domainId must be a UUID'], // pragma: allowlist secret
    ])('rejects %o without touching the database', async (params, detail) => {
      const result = await handler(event(params), lambdaContext);

      expect(result.statusCode).toBe(400);
      expect(apiErrorResponse.parse(body(result))).toEqual({
        code: 'BAD_REQUEST',
        message: 'Invalid request',
        details: [detail],
        requestId: 'request-1',
      });
      expect(pool.connect).not.toHaveBeenCalled();
    });

    test('rejects missing path parameters', async () => {
      const result = await handler(event(null), lambdaContext);

      expect(result.statusCode).toBe(400);
      expect(pool.connect).not.toHaveBeenCalled();
    });
  });

  describe('DSQL conflicts and errors', () => {
    test.each(['OC000', 'OC001', '40001', '08006'])(
      'retries the whole transaction after %s, then succeeds',
      async (code) => {
        store().links = [anchor, dvla];
        let failed = false;
        store().fail = (sql) => {
          if (sql === 'COMMIT' && !failed) {
            failed = true;
            return pgError(code);
          }
          return undefined;
        };

        const result = await handler(event(path), lambdaContext);

        expect(result.statusCode).toBe(200);
        expect(body(result)).toEqual(purged(2));
        expect(pool.connect).toHaveBeenCalledTimes(2);
        expect(store().statementNames()).toContain('ROLLBACK');
        expect(store().links).toEqual([]);
      },
    );

    test('a retry after a concurrent purge of the same group finds it gone and returns 200', async () => {
      store().links = [anchor, dvla];
      let conflicted = false;
      store().fail = (sql) => {
        if (sql === 'COMMIT' && !conflicted) {
          conflicted = true;
          return pgError('OC000');
        }
        return undefined;
      };
      // The other request committed its purge first, so it shows up once this
      // one has rolled back.
      const query = store().connection.query;
      store().connection.query = async (sql, params) => {
        const result = await query(sql, params);
        if (sql === 'ROLLBACK') {
          store().links = [];
        }
        return result;
      };

      const result = await handler(event(path), lambdaContext);

      expect(result.statusCode).toBe(200);
      expect(body(result)).toEqual(nothingPurged);
      expect(pool.connect).toHaveBeenCalledTimes(2);
    });

    test('returns a generic 500 once retries are exhausted, leaving the data untouched', async () => {
      store().links = [anchor, dvla];
      store().fail = (sql) => (sql === 'COMMIT' ? pgError('OC000', 'change conflicts') : undefined);

      const result = await handler(event(path), lambdaContext);

      expect(result.statusCode).toBe(500);
      expect(apiErrorResponse.parse(body(result))).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
        requestId: 'request-1',
      });
      expect(pool.connect).toHaveBeenCalledTimes(3);
      expect(store().links).toEqual([anchor, dvla]);
    });

    test('does not retry a non-transient error, rolls back, and does not leak it', async () => {
      store().links = [anchor, dvla];
      store().attributes = [{ id: 'a1', linked_identifier_id: 'dvla-link', name: 'licence' }];
      store().fail = (sql) =>
        sql.startsWith('DELETE FROM identifier_attributes')
          ? pgError('42501', 'permission denied for table identifier_attributes')
          : undefined;

      const result = await handler(event(path), lambdaContext);

      expect(result.statusCode).toBe(500);
      expect(result.body).not.toContain('permission');
      expect(pool.connect).toHaveBeenCalledOnce();
      // Rolled back: the anchor and link deleted earlier are back.
      expect(store().links).toEqual([anchor, dvla]);
      expect(store().attributes).toHaveLength(1);
      expect(store().releases).toBe(1);
    });
  });
});
