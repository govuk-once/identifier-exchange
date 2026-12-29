import { z } from 'zod';
import { createApiHandler, nullAsEmpty } from '../../handlers/create-api-handler.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { purgeIdentifiers } from '../../db/purge-identifiers/purge-identifiers.query.js';
import {
  type PurgeIdentifiersResponse,
  purgeIdentifiersPathParams,
} from './purge-identifiers.route.js';

// DELETE /purge/{domain}/{domainId}: hard-deletes the idx anchor of an app or
// web identifier, every link in its group and their attributes. Idempotent:
// 200 whether or not anything matched.

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

// purgeIdentifiersRoute has databaseAccess 'delete', so the function runs as
// DeleteDbRole and connects as delete_role, the only role that can DELETE.
const dsqlClients = createDsqlClients(['delete'], { host: CLUSTER_ENDPOINT });

// API Gateway only checks that required parameters are present; it cannot
// check their format. Validate again with the route's own schemas.
const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(purgeIdentifiersPathParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger, telemetry, requestId, traceId }) => {
    const input = event.pathParameters;

    // Retried as a whole on OCC conflicts and transient errors; a retry
    // starts from a fresh snapshot, so it deletes only what is still there.
    const { idxId, removedLinkIds } = await runInTransaction(dsql.deleteClient, (tx) =>
      purgeIdentifiers(tx, input),
    );

    telemetry.setCorrelation(
      { requestId, ...(traceId !== undefined && { traceId }) },
      { anchorFound: idxId !== null, deletedCount: removedLinkIds.length },
    );
    logger.info(idxId ? 'Identifier group purged' : 'No anchor to purge', {
      domain: input.domain,
      idxId,
      removedLinkIds,
    });
    const body: PurgeIdentifiersResponse = {
      purged: true,
      idxId,
      deletedCount: removedLinkIds.length,
    };
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api purgeIdentifiers',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
