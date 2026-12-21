import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as DsqlClientsModule from '../../db/dsql-clients.js';

const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;

const db = vi.hoisted(() => {
  process.env['CLUSTER_ENDPOINT'] = 'cluster.dsql.eu-west-2.on.aws';

  return {
    createDsqlClients: vi.fn(() => ({
      deleteClient: { query: vi.fn(), connect: vi.fn() },
    })),
    runInTransaction: vi.fn(async (_client: unknown, fn: (tx: unknown) => Promise<void>) => fn({})),
  };
});

vi.mock('../../db/dsql-clients.js', async (importOriginal) => ({
  ...(await importOriginal<typeof DsqlClientsModule>()),
  createDsqlClients: db.createDsqlClients,
  runInTransaction: db.runInTransaction,
}));

vi.mock('../../db/linked-identifiers/delete-expired-identifiers.query.js', () => ({
  deleteExpiredIdentifier: vi.fn().mockResolvedValue(undefined),
}));

const { deleteExpiredIdentifier } =
  await import('../../db/linked-identifiers/delete-expired-identifiers.query.js');
const { handler } = await import('./ttl-expiry-processor.handler.js');

const record = (linkedIdentifierId: string, messageId = `msg-${linkedIdentifierId}`): SQSRecord =>
  ({
    messageId,
    body: JSON.stringify({ linkedIdentifierId }),
    eventSource: 'aws:sqs',
  }) as SQSRecord;

const sqsEvent = (...records: SQSRecord[]): SQSEvent => ({ Records: records });
const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

beforeEach(() => {
  vi.mocked(deleteExpiredIdentifier).mockClear();
  vi.mocked(db.runInTransaction).mockClear();
  vi.mocked(db.runInTransaction).mockImplementation(
    async (_client: unknown, fn: (tx: unknown) => Promise<void>) => fn({}),
  );
  vi.mocked(deleteExpiredIdentifier).mockResolvedValue(undefined);
});

describe('ttl-expiry-processor handler', () => {
  test('creates a delete client bound to the cluster endpoint', () => {
    expect(db.createDsqlClients).toHaveBeenCalledWith(['delete'], {
      host: 'cluster.dsql.eu-west-2.on.aws',
    });
  });

  test('returns empty batchItemFailures when all records succeed', async () => {
    const result = await handler(sqsEvent(record(uuid(1)), record(uuid(2))), lambdaContext);

    expect(result.batchItemFailures).toHaveLength(0);
  });

  test('calls deleteExpiredIdentifier once per record', async () => {
    const id1 = uuid(1);
    const id2 = uuid(2);

    await handler(sqsEvent(record(id1), record(id2)), lambdaContext);

    expect(deleteExpiredIdentifier).toHaveBeenCalledTimes(2);
    expect(deleteExpiredIdentifier).toHaveBeenCalledWith(expect.anything(), id1);
    expect(deleteExpiredIdentifier).toHaveBeenCalledWith(expect.anything(), id2);
  });

  test('returns empty batchItemFailures when there are no records', async () => {
    const result = await handler(sqsEvent(), lambdaContext);

    expect(result.batchItemFailures).toHaveLength(0);
  });

  test('adds the messageId to batchItemFailures when deleteExpiredIdentifier throws a data error', async () => {
    vi.mocked(deleteExpiredIdentifier)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('constraint violation'));

    const result = await handler(
      sqsEvent(record(uuid(1), 'msg-a'), record(uuid(2), 'msg-b')),
      lambdaContext,
    );

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'msg-b' }]);
  });

  test('succeeds records before a failing one and adds only the failing one to batchItemFailures', async () => {
    vi.mocked(deleteExpiredIdentifier)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('occ conflict'))
      .mockResolvedValueOnce(undefined);

    const result = await handler(
      sqsEvent(record(uuid(1), 'msg-a'), record(uuid(2), 'msg-b'), record(uuid(3), 'msg-c')),
      lambdaContext,
    );

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'msg-b' }]);
  });

  test('throws for a PG connection error (08000) to fail the whole batch', async () => {
    const connectionError = Object.assign(new Error('connection failure'), { code: '08000' });
    vi.mocked(db.runInTransaction).mockRejectedValueOnce(connectionError);

    await expect(handler(sqsEvent(record(uuid(1), 'msg-a')), lambdaContext)).rejects.toThrow(
      'connection failure',
    );
  });

  test('throws for PG connection errors 08003, 08006, and 57P01', async () => {
    for (const code of ['08003', '08006', '57P01']) {
      const error = Object.assign(new Error('connection lost'), { code });
      vi.mocked(db.runInTransaction).mockRejectedValueOnce(error);

      await expect(handler(sqsEvent(record(uuid(1), 'msg-a')), lambdaContext)).rejects.toThrow(
        'connection lost',
      );
    }
  });

  test('routes non-connection errors to batchItemFailures instead of throwing', async () => {
    const dataError = Object.assign(new Error('40001 occ'), { code: '40001' });
    vi.mocked(db.runInTransaction).mockRejectedValueOnce(dataError);

    const result = await handler(sqsEvent(record(uuid(1), 'msg-a')), lambdaContext);

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'msg-a' }]);
  });
});
