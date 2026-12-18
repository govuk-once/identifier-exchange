import { createSQSHandler } from '../../handlers/create-sqs-handler.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';

const { CLUSTER_ARN } = requireEnvVars('CLUSTER_ARN');

export const handler = createSQSHandler(
  async (body, { logger }) => {
    logger.info('CDC event received', { clusterArn: CLUSTER_ARN, body });
  },
  { serviceName: 'exchange-api cdc' },
);
