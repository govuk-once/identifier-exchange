import { KMSClient } from '@aws-sdk/client-kms';
import { z } from 'zod';
import { createApiHandler, nullAsEmpty } from '../../api/create-api-handler.js';
import { ConflictError, NotFoundError } from '../../api/http-errors.js';
import { requireEnvVars } from '../../api/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { IdentifierAttributeDto } from '../../db/identifier-attributes/identifier-attribute.js';
import {
  exchangedIds,
  findExchangedIdentifiers,
  toExchangedIdentity,
} from '../../db/linked-identifiers/exchange-identifier.query.js';
import {
  type ExchangeIdentifierResponse,
  exchangeIdentifierPathParams,
} from '../../routes/exchange-identifier/exchange-identifier.route.js';
import { decryptIdentifierAttributes } from '../../db/identifier-attributes/identifier-attribute.utils.js';

const { CLUSTER_ENDPOINT, DATA_ENCRYPTION_KEY_ARN } = requireEnvVars(
  'CLUSTER_ENDPOINT',
  'DATA_ENCRYPTION_KEY_ARN',
);

// exchangeIdentifierRoute has databaseAccess 'readonly', so the function runs
// as ReadOnlyDbRole and can only connect as readonly_role. That role can also
// decrypt with the data encryption key (DataMigratorStack).
const dsqlClients = createDsqlClients(['read'], { host: CLUSTER_ENDPOINT });
const attributeDto = new IdentifierAttributeDto({
  kms: new KMSClient({}),
  keyId: DATA_ENCRYPTION_KEY_ARN,
});

// API Gateway only checks that path parameters are present; check their format.
const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(exchangeIdentifierPathParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger }) => {
    const { service, serviceId, linkedService } = event.pathParameters;

    const found = await runInTransaction(dsql.readClient, async (tx) => {
      const links = await findExchangedIdentifiers(tx, { service, serviceId, linkedService });
      const ids = exchangedIds(links);
      if (ids.length === 0) {
        throw new NotFoundError(
          'NOT_FOUND',
          `No ${linkedService} identifier linked to ${service} identifier ${serviceId}`,
        );
      }
      // An unscoped exchange answers with one identity; several means the
      // links are inconsistent, and picking one could hand back someone else's.
      if (ids.length > 1) {
        throw new ConflictError(
          'MULTIPLE_LINKED_IDENTIFIERS',
          `${service} identifier ${serviceId} is linked to ${ids.length} ${linkedService} identifiers; expected one`,
        );
      }
      return { identity: toExchangedIdentity(links), linkCount: links.length };
    });

    // After the transaction, so no connection is held open during KMS calls.
    const { exchangedId, createdAt, attributes } = await decryptIdentifierAttributes(
      found.identity,
      (attribute) => attributeDto.decryptValue(attribute),
    );

    logger.info('Identifier exchanged', {
      // 'service' is a reserved Powertools Logger key and would be dropped.
      sourceService: service,
      linkedService,
      linkCount: found.linkCount,
    });
    const body: ExchangeIdentifierResponse = {
      service,
      serviceId,
      linkedService,
      exchangedId,
      exchangedService: linkedService,
      createdAt,
      attributes,
    };
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api exchangeIdentifier',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
