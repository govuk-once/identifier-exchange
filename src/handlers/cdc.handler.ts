import { Logger } from '@aws-lambda-powertools/logger';
import type { SQSEvent } from 'aws-lambda';
import { requireEnvVars } from '../api/require-env-vars.js';

const { CLUSTER_ARN } = requireEnvVars('CLUSTER_ARN');

const logger = new Logger({ serviceName: 'exchange-api cdc' });

export const handler = async (event: SQSEvent): Promise<void> => {
  for (const record of event.Records) {
    logger.info('CDC event received', {
      clusterArn: CLUSTER_ARN,
      messageId: record.messageId,
      body: record.body,
    });
  }
};
