import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context, SQSEvent } from 'aws-lambda';
import { requireEnvVars } from '../api/require-env-vars.js';

const { CLUSTER_ARN } = requireEnvVars('CLUSTER_ARN');

const logger = new Logger({ serviceName: 'exchange-api cdc' });
const tracer = new Tracer({ serviceName: 'exchange-api cdc' });

export const handler = async (event: SQSEvent, context: Context): Promise<void> => {
  logger.addContext(context);
  tracer.annotateColdStart();
  tracer.addServiceNameAnnotation();

  for (const record of event.Records) {
    logger.info('CDC event received', {
      clusterArn: CLUSTER_ARN,
      messageId: record.messageId,
      body: record.body,
    });
  }
};
