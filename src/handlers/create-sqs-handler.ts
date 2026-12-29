import type { Context, SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { type DsqlClients } from '../db/dsql-clients.js';
import {
  type BaseHandlerContext,
  type BaseHandlerOptions,
  createHandlerDeps,
  buildHandlerContext,
} from './handler-context.js';

export type { BaseHandlerContext as SqsHandlerContext };

export interface SqsHandlerOptions<
  TBody,
  TClients = DsqlClients,
> extends BaseHandlerOptions<TClients> {
  /** Deserialises a record's body string. Defaults to JSON.parse. */
  parseBody?: (raw: string) => TBody;
  /**
   * Returns true when an error should fail the whole SQS batch rather than
   * routing the one record to the DLQ. Defaults to checking DSQL connection
   * error codes (08000, 08003, 08006, 57P01): if DSQL is unreachable, retrying
   * individual records would just fill the DLQ with the same error.
   */
  isBatchLevelError?: (error: unknown) => boolean;
}

// PG codes that mean the DSQL connection is broken. runInTransaction already
// retried on these; a persistent failure means DSQL is unreachable, so the
// whole batch should retry rather than routing individual records to the DLQ.
const DSQL_CONNECTION_CODES = new Set(['08000', '08003', '08006', '57P01']);

const isDsqlConnectionError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return DSQL_CONNECTION_CODES.has(String(error.code));
};

export const createSQSHandler = <TBody = unknown, TClients = DsqlClients>(
  fn: (body: TBody, context: BaseHandlerContext<TClients>) => Promise<void>,
  options: SqsHandlerOptions<TBody, TClients> = {},
) => {
  const { logger, tracer, telemetry, dsql } = createHandlerDeps(options);
  const parseBody = options.parseBody ?? ((raw: string) => JSON.parse(raw) as TBody);
  const isBatchLevelError = options.isBatchLevelError ?? isDsqlConnectionError;

  return async (event: SQSEvent, lambdaContext: Context): Promise<SQSBatchResponse> => {
    logger.addContext(lambdaContext);
    tracer.annotateColdStart();
    tracer.addServiceNameAnnotation();

    const context = buildHandlerContext({ logger, telemetry, dsql }, lambdaContext);
    const batchItemFailures: { itemIdentifier: string }[] = [];

    for (const record of event.Records) {
      try {
        await fn(parseBody(record.body), context); // NOSONAR: sequential intentional — parallel processing risks duplicate work if a record retries
      } catch (error) {
        if (isBatchLevelError(error)) {
          logger.error('Batch-level error — failing whole batch', { error });
          throw error;
        }
        logger.error('Failed to process SQS record', { messageId: record.messageId, error });
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
};
