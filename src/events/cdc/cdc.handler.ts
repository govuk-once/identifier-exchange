import type { Context, KinesisStreamBatchResponse, KinesisStreamEvent } from 'aws-lambda';
import { createHandlerDeps, buildHandlerContext } from '../../handlers/handler-context.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';

const { CLUSTER_ARN } = requireEnvVars('CLUSTER_ARN');
const { logger, tracer, telemetry, dsql } = createHandlerDeps({
  serviceName: 'identifier-events cdc',
});

export const handler = async (
  event: KinesisStreamEvent,
  lambdaContext: Context,
): Promise<KinesisStreamBatchResponse> => {
  tracer.annotateColdStart();
  tracer.addServiceNameAnnotation();
  const ctx = buildHandlerContext({ logger, telemetry, dsql }, lambdaContext);

  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    try {
      const body = JSON.parse(
        Buffer.from(record.kinesis.data, 'base64').toString('utf-8'),
      ) as unknown;
      ctx.logger.info('CDC event received', { clusterArn: CLUSTER_ARN, body });
    } catch (error) {
      ctx.logger.error('Failed to process CDC record', {
        sequenceNumber: record.kinesis.sequenceNumber,
        error,
      });
      batchItemFailures.push({ itemIdentifier: record.kinesis.sequenceNumber });
    }
  }

  return { batchItemFailures };
};
