import { z } from 'zod';
import { createApiHandler, nullAsEmpty } from '../../handlers/create-api-handler.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { unlinkIdentifier } from '../../db/unlink-identifiers/unlink-identifier.query.js';
import {
  type UnlinkIdentifierResponse,
  unlinkIdentifierPathParams,
  unlinkIdentifierQueryParams,
} from '../unlink-identifier/unlink-identifier.route.js';

// DELETE /unlink/{service}/{serviceId}/{linkedService}: hard-deletes the
// matching links and their attributes, always keeping the idx anchor.
// Idempotent: 200 whether or not anything matched.

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

// unlinkIdentifierRoute has databaseAccess 'delete', so the function runs as
// DeleteDbRole and connects as delete_role, the only role that can DELETE.
const dsqlClients = createDsqlClients(['delete'], { host: CLUSTER_ENDPOINT });

// API Gateway only checks that required parameters are present; it cannot
// check their format. Validate again with the route's own schemas.
const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(unlinkIdentifierPathParams),
  queryStringParameters: nullAsEmpty(unlinkIdentifierQueryParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger, telemetry, requestId, traceId }) => {
    const input = { ...event.pathParameters, ...event.queryStringParameters };

    // Retried as a whole on OCC conflicts and transient errors; a retry
    // starts from a fresh snapshot, so it deletes only what is still there.
    const { removedLinkIds } = await runInTransaction(dsql.deleteClient, (tx) =>
      unlinkIdentifier(tx, input),
    );

    telemetry.setCorrelation(
      { requestId, ...(traceId !== undefined && { traceId }) },
      { removedCount: removedLinkIds.length },
    );
    logger.info(removedLinkIds.length > 0 ? 'Links removed' : 'No matching link', {
      // 'service' is a reserved Powertools Logger key and would be dropped.
      sourceService: input.service,
      linkedService: input.linkedService,
      removedLinkIds,
    });
    const body: UnlinkIdentifierResponse = { unlinked: true };
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api unlinkIdentifier',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
