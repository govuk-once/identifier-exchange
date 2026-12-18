import { z } from 'zod';
import { createApiHandler, nullAsEmpty } from '../../handlers/create-api-handler.js';
import { NotFoundError } from '../../handlers/http-errors.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { getAllIdentifiers } from '../../db/linked-identifiers/get-all-identifiers.query.js';
import {
  type GetAllIdentifiersResponse,
  getAllIdentifiersPathParams,
  getAllIdentifiersQueryParams,
} from '../../routes/get-all-identifiers/get-all-identifiers.route.js';

const { CLUSTER_ENDPOINT } = requireEnvVars('CLUSTER_ENDPOINT');

const dsqlClients = createDsqlClients(['read'], { host: CLUSTER_ENDPOINT });

const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(getAllIdentifiersPathParams),
  queryStringParameters: nullAsEmpty(getAllIdentifiersQueryParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger }) => {
    const { service, serviceId } = event.pathParameters;
    const { scope, scopeId } = event.queryStringParameters;

    const links = await runInTransaction(dsql.readClient, async (tx) => {
      const found = await getAllIdentifiers(tx, {
        service,
        serviceId,
        ...(scope !== undefined && { scope }),
        ...(scopeId !== undefined && { scopeId }),
      });
      if (found.length === 0) {
        throw new NotFoundError(
          'NOT_FOUND',
          `No linked identifiers found for ${service} identifier ${serviceId}`,
        );
      }
      return found;
    });

    const linkedIdentifiers = links.map(
      ({ service: s, serviceId: sId, linkedService, linkedServiceId, createdAt }) => ({
        service: s,
        serviceId: sId,
        linkedService,
        linkedServiceId,
        createdAt,
        ...(scope !== undefined && { scope }),
        ...(scopeId !== undefined && { scopeId }),
      }),
    );

    logger.info('All identifiers retrieved', {
      // 'service' is a reserved Powertools Logger key and would be dropped.
      sourceService: service,
      linkCount: linkedIdentifiers.length,
    });
    const body: GetAllIdentifiersResponse = { service, serviceId, linkedIdentifiers };
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api getAllIdentifiers',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
