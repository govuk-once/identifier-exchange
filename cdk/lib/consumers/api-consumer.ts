import * as cdk from 'aws-cdk-lib';
import type * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as kms from 'aws-cdk-lib/aws-kms';
import { Construct } from 'constructs';
import type { RouteDefinition } from '../../../src/routes/define-route.js';
import { API_STAGE_NAME } from '../api/exchange-api-spec.js';
import { ContextHelper } from '../utils/context-helper.js';

const ROLE_NAME_MAX_LENGTH = 64;

export interface ApiConsumerProps {
  consumerName: string;
  principalName: string;
  principalArn: string;
  externalId: string;
  /** operationIds of the routes it may call. */
  endpoints: readonly string[];
  /** Every route on the API. */
  routes: readonly RouteDefinition[];
  api: apigateway.RestApi;
  /**
   * Encrypts the consumer's config secret (see ApiConsumerConfig). The
   * principal is granted decrypt on it, through Secrets Manager only.
   */
  encryptionKey: kms.Key;
}

/**
 * One principal of an external consumer of the Exchange API: a role in this
 * account that only it may assume, and sign requests (SigV4) with, allowed
 * only the routes in `endpoints`.
 *
 * Principals do not share a role because IAM could not then tell them apart.
 * Their connection details are shared, in one secret per consumer (see
 * ApiConsumerConfig). ExchangeApiStack separately allows the consumer's VPC
 * endpoint.
 */
export class ApiConsumer extends Construct {
  public readonly principalName: string;
  public readonly principal: iam.ArnPrincipal;
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: ApiConsumerProps) {
    super(scope, id);

    const { consumerName, principalName, externalId, api, encryptionKey } = props;
    const stack = cdk.Stack.of(this);
    const name = `${consumerName}-${principalName}`;
    const principal = new iam.ArnPrincipal(props.principalArn);
    this.principalName = principalName;
    this.principal = principal;

    const roleName = ContextHelper.get(this, 'resourceName', `consumer-${name}`);
    if (roleName.length > ROLE_NAME_MAX_LENGTH) {
      throw new Error(
        `Consumer ${name}: role name ${roleName} is longer than ${ROLE_NAME_MAX_LENGTH} characters`,
      );
    }

    this.role = new iam.Role(this, 'Role', {
      roleName,
      description: `Assumed by ${consumerName} (${principalName}) to call the Exchange API`,
      assumedBy: principal.withConditions({ StringEquals: { 'sts:ExternalId': externalId } }),
    });
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeGrantedEndpoints',
        actions: ['execute-api:Invoke'],
        resources: props.endpoints.map((operationId) => {
          const route = props.routes.find((candidate) => candidate.operationId === operationId);
          if (!route) {
            throw new Error(`Consumer ${name}: no route has operationId ${operationId}`);
          }
          return api.arnForExecuteApi(
            route.method,
            route.path.replaceAll(/\{[^}]+\}/g, '*'),
            API_STAGE_NAME,
          );
        }),
      }),
    );

    // Reading a secret encrypted with another account's key needs access to
    // the key as well; only through Secrets Manager.
    encryptionKey.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [principal],
        actions: ['kms:Decrypt', 'kms:DescribeKey'],
        resources: ['*'],
        conditions: {
          StringEquals: { 'kms:ViaService': `secretsmanager.${stack.region}.amazonaws.com` },
        },
      }),
    );

    new cdk.CfnOutput(this, 'RoleArn', {
      value: this.role.roleArn,
      description: `Role that ${consumerName} (${principalName}) assumes to call the API`,
    });
  }
}
