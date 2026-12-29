import type { Context, KinesisStreamEvent, KinesisStreamRecord } from 'aws-lambda';
import { describe, expect, test, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CLUSTER_ARN'] = 'arn:aws:dsql:eu-west-2:123456789012:cluster/test-cluster';
});

const { handler } = await import('./cdc.handler.js');

const record = (body: unknown, sequenceNumber = 'seq-1'): KinesisStreamRecord => ({
  kinesis: {
    data: Buffer.from(JSON.stringify(body)).toString('base64'),
    sequenceNumber,
    partitionKey: 'pk',
    kinesisSchemaVersion: '1.0',
    approximateArrivalTimestamp: Date.now() / 1000,
  },
  eventSource: 'aws:kinesis',
  eventID: `shardId-000000000000:${sequenceNumber}`,
  invokeIdentityArn: 'arn:aws:iam::123456789012:role/lambda-role',
  eventVersion: '1.0',
  eventName: 'aws:kinesis:record',
  eventSourceARN: 'arn:aws:kinesis:eu-west-2:123456789012:stream/test-stream',
  awsRegion: 'eu-west-2',
});

const kinesisEvent = (...records: KinesisStreamRecord[]): KinesisStreamEvent => ({
  Records: records,
});
const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

describe('cdc handler', () => {
  test('resolves when there are no records', async () => {
    await expect(handler(kinesisEvent(), lambdaContext)).resolves.toEqual({
      batchItemFailures: [],
    });
  });

  test('processes each record in the batch without error', async () => {
    await expect(
      handler(
        kinesisEvent(
          record({ type: 'INSERT', table: 'linked_identifiers' }),
          record({ type: 'DELETE', table: 'linked_identifiers' }, 'seq-2'),
        ),
        lambdaContext,
      ),
    ).resolves.toEqual({ batchItemFailures: [] });
  });

  test('does not throw on unexpected body shapes', async () => {
    await expect(handler(kinesisEvent(record('plain string')), lambdaContext)).resolves.toEqual({
      batchItemFailures: [],
    });
  });

  test('reports sequence number of records that fail to parse', async () => {
    const badRecord: KinesisStreamRecord = {
      ...record({}, 'seq-bad'),
      kinesis: {
        ...record({}, 'seq-bad').kinesis,
        data: 'not-valid-base64-json!!!',
      },
    };
    const result = await handler(kinesisEvent(badRecord), lambdaContext);
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'seq-bad' }]);
  });
});
