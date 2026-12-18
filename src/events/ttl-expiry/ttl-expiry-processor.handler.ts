import { requireEnvVars } from '../../handlers/require-env-vars.js';
import { createSQSHandler } from '../../handlers/create-sqs-handler.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { deleteExpiredIdentifier } from '../../db/linked-identifiers/delete-expired-identifiers.query.js';

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

const dsqlClients = createDsqlClients(['delete'], { host: CLUSTER_ENDPOINT });

export const handler = createSQSHandler<{ linkedIdentifierId: string }>(
  async ({ linkedIdentifierId }, { runInTransaction, logger }) => {
    await runInTransaction(dsqlClients.deleteClient, (tx) =>
      deleteExpiredIdentifier(tx, linkedIdentifierId),
    ); // NOSONAR: sequential intentional — parallel DSQL transactions increase OCC conflicts
    logger.debug('Deleted expired identifier', { linkedIdentifierId });
  },
  {
    serviceName: 'identifier-events ttl-expiry-processor',
    dsqlClients,
  },
);
