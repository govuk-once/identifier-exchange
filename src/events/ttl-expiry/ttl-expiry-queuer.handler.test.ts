import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { Context, ScheduledEvent } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as DsqlClientsModule from '../../db/dsql-clients.js';
import { PAGE_SIZE } from '../../db/linked-identifiers/get-expired-identifiers.query.js';

const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;

const db = vi.hoisted(() => {
  process.env['CLUSTER_ENDPOINT'] = 'cluster.dsql.eu-west-2.on.aws';
  process.env['QUEUE_URL'] = 'https://sqs.eu-west-2.amazonaws.com/123456789012/ttl-expiry';

  const readQuery = vi.fn(async () => ({ rows: [] as { id: string }[] }));
  return {
    readQuery,
    createDsqlClients: vi.fn(() => ({ readClient: { query: readQuery, connect: vi.fn() } })),
  };
});

vi.mock('../../db/dsql-clients.js', async (importOriginal) => ({
  ...(await importOriginal<typeof DsqlClientsModule>()),
  createDsqlClients: db.createDsqlClients,
}));

const sqsSend = vi.spyOn(SQSClient.prototype, 'send').mockResolvedValue({
  Successful: [],
  Failed: [],
} as never);

const { handler } = await import('./ttl-expiry-queuer.handler.js');

const scheduledEvent = {} as ScheduledEvent;
const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

beforeEach(() => {
  db.readQuery.mockResolvedValue({ rows: [] });
  sqsSend.mockResolvedValue({ Successful: [], Failed: [] } as never);
  sqsSend.mockClear();
  db.readQuery.mockClear();
});

describe('ttl-expiry-queuer handler', () => {
  test('creates a read client bound to the cluster endpoint', () => {
    expect(db.createDsqlClients).toHaveBeenCalledWith(['read'], {
      host: 'cluster.dsql.eu-west-2.on.aws',
    });
  });

  test('makes no SQS calls when there are no expired identifiers', async () => {
    await handler(scheduledEvent, lambdaContext);

    expect(sqsSend).not.toHaveBeenCalled();
  });

  test('enqueues each expired id as a separate SQS message', async () => {
    const ids = [uuid(1), uuid(2), uuid(3)];
    db.readQuery.mockResolvedValueOnce({ rows: ids.map((id) => ({ id })) });

    await handler(scheduledEvent, lambdaContext);

    expect(sqsSend).toHaveBeenCalledOnce();
    const command = sqsSend.mock.calls[0]?.[0] as SendMessageBatchCommand;
    expect(command.input.QueueUrl).toBe(process.env['QUEUE_URL']);
    expect(command.input.Entries).toHaveLength(3);
    expect(command.input.Entries?.map((e) => JSON.parse(e.MessageBody ?? ''))).toEqual(
      ids.map((linkedIdentifierId) => ({ linkedIdentifierId })),
    );
  });

  test('sends multiple SQS batches of 10 for a page larger than 10', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => uuid(i));
    db.readQuery.mockResolvedValueOnce({ rows: ids.map((id) => ({ id })) });

    await handler(scheduledEvent, lambdaContext);

    // 25 ids → 3 batches: 10, 10, 5
    expect(sqsSend).toHaveBeenCalledTimes(3);
    expect(sqsSend.mock.calls[0]?.[0]).toBeInstanceOf(SendMessageBatchCommand);
  });

  test('pages through results until nextCursor is null', async () => {
    const page1 = Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: uuid(i) }));
    const page2 = [{ id: uuid(PAGE_SIZE) }];
    db.readQuery.mockResolvedValueOnce({ rows: page1 }).mockResolvedValueOnce({ rows: page2 });

    await handler(scheduledEvent, lambdaContext);

    expect(db.readQuery).toHaveBeenCalledTimes(2);
    // Second page call uses the last id of page1 as cursor
    expect(db.readQuery).toHaveBeenNthCalledWith(2, expect.any(String), [
      uuid(PAGE_SIZE - 1),
      expect.any(Number),
    ]);
  });

  test('logs and counts partial SQS send failures without throwing', async () => {
    db.readQuery.mockResolvedValueOnce({ rows: [{ id: uuid(1) }, { id: uuid(2) }] });
    sqsSend.mockResolvedValueOnce({
      Successful: [],
      Failed: [{ Id: '0', Code: 'ServiceUnavailable', Message: 'throttled', SenderFault: false }],
    } as never);

    await expect(handler(scheduledEvent, lambdaContext)).resolves.toBeUndefined();
  });
});
