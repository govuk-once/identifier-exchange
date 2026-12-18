import { KMSClient } from '@aws-sdk/client-kms';
import { z } from 'zod';
import { createApiHandler, nullAsEmpty } from '../../handlers/create-api-handler.js';
import { NotFoundError } from '../../handlers/http-errors.js';
import { requireEnvVars } from '../../handlers/require-env-vars.js';
import { createDsqlClients } from '../../db/dsql-clients.js';
import { IdentifierAttributeDto } from '../../db/identifier-attributes/identifier-attribute.js';
import { decryptIdentifierAttributes } from '../../db/identifier-attributes/identifier-attribute.utils.js';
import { findLinkedIdentifiers } from '../../db/linked-identifiers/get-linked-identifier.query.js';
import {
  type GetLinkedIdentifierResponse,
  getLinkedIdentifierPathParams,
} from './get-linked-identifier.route.js';

// GET /link/{service}/{serviceId}/{linkedService}/{linkedServiceId}: 200 with
// the link between the two identifiers and its decrypted attributes, or 404
// when they are not linked (or the link has expired).

const { CLUSTER_ENDPOINT, DATA_ENCRYPTION_KEY_ARN } = requireEnvVars(
  'CLUSTER_ENDPOINT',
  'DATA_ENCRYPTION_KEY_ARN',
);

// getLinkedIdentifierRoute has databaseAccess 'readonly', so the function runs
// as ReadOnlyDbRole and can only connect as readonly_role. That role can also
// decrypt with the data encryption key (DataMigratorStack).
const dsqlClients = createDsqlClients(['read'], { host: CLUSTER_ENDPOINT });
const attributeDto = new IdentifierAttributeDto({
  kms: new KMSClient({}),
  keyId: DATA_ENCRYPTION_KEY_ARN,
});

// API Gateway only checks that path parameters are present; check their format.
const requestSchema = z.looseObject({
  pathParameters: nullAsEmpty(getLinkedIdentifierPathParams),
});

export const handler = createApiHandler(
  async (event, { dsql, runInTransaction, logger }) => {
    const { service, serviceId, linkedService, linkedServiceId } = event.pathParameters;

    const link = await runInTransaction(dsql.readClient, async (tx) => {
      const found = await findLinkedIdentifiers(tx, {
        service,
        serviceId,
        linkedService,
        linkedServiceId,
      });
      const [newest, ...others] = found;
      if (!newest) {
        throw new NotFoundError(
          'NOT_FOUND',
          `${service} identifier ${serviceId} is not linked to ${linkedService} identifier ${linkedServiceId}`,
        );
      }
      // Only one link per pair should exist, but the unique index treats a
      // different scope, or the pair stored the other way round, as another
      // link. Answer with the newest and flag the rest.
      if (others.length > 0) {
        logger.warn('More than one link between the identifiers; returning the newest', {
          linkIds: found.map(({ id }) => id),
        });
      }
      return newest;
    });

    // After the transaction, so no connection is held open during KMS calls.
    const body: GetLinkedIdentifierResponse = await decryptIdentifierAttributes(link, (attribute) =>
      attributeDto.decryptValue(attribute),
    );

    logger.info('Link found', {
      // 'service' is a reserved Powertools Logger key and would be dropped.
      sourceService: service,
      linkedService,
      linkId: body.id,
    });
    return { statusCode: 200, body };
  },
  {
    serviceName: 'exchange-api getLinkedIdentifier',
    zodRequestValidator: requestSchema,
    dsqlClients,
  },
);
