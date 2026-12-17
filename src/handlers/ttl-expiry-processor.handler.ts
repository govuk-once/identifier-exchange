import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context, SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { requireEnvVars } from '../api/require-env-vars.js';
import { createDsqlClients, runInTransaction } from '../db/dsql-clients.js';
import { deleteExpiredIdentifier } from '../db/linked-identifiers/delete-expired-identifiers.query.js';

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

const logger = new Logger({ serviceName: 'exchange-api ttl-expiry-processor' });
const tracer = new Tracer({ serviceName: 'exchange-api ttl-expiry-processor' });

const { deleteClient } = createDsqlClients(['delete'], { host: CLUSTER_ENDPOINT });

// PG codes to check if the connection is broken. runInTransaction already
// retried these; if it still throws, DSQL is unreachable and the whole batch
// should retry rather than individual records being routed to the DLQ.
const CONNECTION_ERROR_CODES = new Set(['08000', '08003', '08006', '57P01']);

const isConnectionError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return CONNECTION_ERROR_CODES.has(String(error.code));
};

export const handler = async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
  logger.addContext(context);
  tracer.annotateColdStart();
  tracer.addServiceNameAnnotation();

  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    const { linkedIdentifierId } = JSON.parse(record.body) as { linkedIdentifierId: string };

    try {
      await runInTransaction(deleteClient, (tx) => deleteExpiredIdentifier(tx, linkedIdentifierId)); // NOSONAR: sequential intentional — parallel DSQL transactions increase OCC conflicts
      logger.debug('Deleted expired identifier', { linkedIdentifierId });
    } catch (error) {
      if (isConnectionError(error)) {
        logger.error('DSQL connection failure — failing whole batch', { error });
        throw error;
      }
      logger.error('Failed to delete expired identifier', {
        messageId: record.messageId,
        linkedIdentifierId,
        error,
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};
