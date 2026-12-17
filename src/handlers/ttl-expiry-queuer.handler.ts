import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { SendMessageBatchRequestEntry } from '@aws-sdk/client-sqs';
import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context, ScheduledEvent } from 'aws-lambda';
import { requireEnvVars } from '../api/require-env-vars.js';
import { createDsqlClients } from '../db/dsql-clients.js';
import {
  NIL_UUID,
  getExpiredIdentifierPage,
} from '../db/linked-identifiers/get-expired-identifiers.query.js';

const { CLUSTER_ENDPOINT, QUEUE_URL } = requireEnvVars('CLUSTER_ENDPOINT', 'QUEUE_URL');

const logger = new Logger({ serviceName: 'exchange-api ttl-expiry-queuer' });
const tracer = new Tracer({ serviceName: 'exchange-api ttl-expiry-queuer' });

const { readClient } = createDsqlClients(['read'], { host: CLUSTER_ENDPOINT });
const sqsClient = new SQSClient({});

// SendMessageBatch allows at most 10 entries per call.
const SQS_BATCH_SIZE = 10;

const enqueuePage = async (ids: string[]): Promise<number> => {
  let failureCount = 0;

  for (let i = 0; i < ids.length; i += SQS_BATCH_SIZE) {
    const chunk = ids.slice(i, i + SQS_BATCH_SIZE);
    const entries: SendMessageBatchRequestEntry[] = chunk.map((id, index) => ({
      Id: String(index),
      MessageBody: JSON.stringify({ linkedIdentifierId: id }),
    }));

    const response = await sqsClient.send(
      // NOSONAR: sequential intentional, each chunk depends on the loop index
      new SendMessageBatchCommand({ QueueUrl: QUEUE_URL, Entries: entries }),
    );

    if (response.Failed && response.Failed.length > 0) {
      failureCount += response.Failed.length;
      for (const failure of response.Failed) {
        logger.error('Failed to enqueue expired identifier', {
          batchEntryId: failure.Id,
          code: failure.Code,
          message: failure.Message,
        });
      }
    }
  }

  return failureCount;
};

export const handler = async (_event: ScheduledEvent, context: Context): Promise<void> => {
  logger.addContext(context);
  tracer.annotateColdStart();
  tracer.addServiceNameAnnotation();

  let cursor = NIL_UUID;
  let totalEnqueued = 0;
  let totalFailed = 0;
  let page = 0;

  for (;;) {
    const { ids, nextCursor } = await getExpiredIdentifierPage(readClient, cursor);

    if (ids.length === 0) {
      break;
    }

    const failureCount = await enqueuePage(ids);
    page += 1;
    totalEnqueued += ids.length - failureCount;
    totalFailed += failureCount;

    logger.info('Enqueued page of expired identifiers', { page, count: ids.length, failureCount });

    if (nextCursor === null) {
      break;
    }
    cursor = nextCursor;
  }

  logger.info('TTL expiry queuer complete', { totalEnqueued, totalFailed, pages: page });
};
