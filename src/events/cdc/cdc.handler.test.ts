import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import { describe, expect, test, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CLUSTER_ARN'] = 'arn:aws:dsql:eu-west-2:123456789012:cluster/test-cluster';
});

const { handler } = await import('./cdc.handler.js');

const record = (body: unknown, messageId = 'msg-1'): SQSRecord =>
  ({
    messageId,
    body: JSON.stringify(body),
    eventSource: 'aws:sqs',
  }) as SQSRecord;

const sqsEvent = (...records: SQSRecord[]): SQSEvent => ({ Records: records });
const lambdaContext = { awsRequestId: 'aws-request-1' } as Context;

describe('cdc handler', () => {
  test('resolves when there are no records', async () => {
    await expect(handler(sqsEvent(), lambdaContext)).resolves.toEqual({ batchItemFailures: [] });
  });

  test('processes each record in the batch without error', async () => {
    await expect(
      handler(
        sqsEvent(
          record({ type: 'INSERT', table: 'linked_identifiers' }),
          record({ type: 'DELETE', table: 'linked_identifiers' }, 'msg-2'),
        ),
        lambdaContext,
      ),
    ).resolves.toEqual({ batchItemFailures: [] });
  });

  test('does not throw on unexpected body shapes', async () => {
    await expect(handler(sqsEvent(record('plain string')), lambdaContext)).resolves.toEqual({
      batchItemFailures: [],
    });
  });
});
