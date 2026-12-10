import z from 'zod';
import { createApiHandler, nullAsEmpty } from '../../api/create-api-handler.js';
import { requireEnvVars } from '../../api/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { purgeIdentifiers } from '../../db/purge-identifiers/puge-identifiers.query.js';
import type { PurgeIdentifiersResponse } from './purge-identifiers.route.js';
import { purgeIdentifiersPathParams } from './purge-identifiers.route.js';

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

const dsqlClients = createDsqlClients(['delete'], { host: CLUSTER_ENDPOINT });

const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(purgeIdentifiersPathParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger }) => {
    const input = event.pathParameters;

    const { removedLinkIds } = await runInTransaction(dsql.deleteClient, (tx) =>
      purgeIdentifiers(tx, input),
    );

    logger.info(removedLinkIds.length > 0 ? 'Links removed' : 'No matching link', {
      // 'service' is a reserved Powertools Logger key and would be dropped.
      sourceService: input.service,
      removedLinkIds,
    });
    const body: PurgeIdentifiersResponse = { purged: true };
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api purgeIdentifiers',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
