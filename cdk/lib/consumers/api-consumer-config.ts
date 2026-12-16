import * as cdk from 'aws-cdk-lib';
import type * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as kms from 'aws-cdk-lib/aws-kms';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import type { ApiConsumer } from './api-consumer.js';
import { ContextHelper } from '../utils/context-helper.js';

export interface ApiConsumerConfigProps {
  consumerName: string;
  externalId: string;
  /** Every principal of the consumer. */
  principals: readonly ApiConsumer[];
  api: apigateway.RestApi;
  /** Encrypts the secret. ApiConsumer grants each principal decrypt on it. */
  encryptionKey: kms.Key;
}

/**
 * One secret per external consumer holding what all of its principals need to
 * connect, so the consumer has a single ARN to configure:
 *
 *   {
 *     "region", "apiAccountId", "apiUrl", "externalId",
 *     "principals": { "<principalName>": { "roleArn": "..." } }
 *   }
 *
 * Connection details rather than credentials: a principal still has to assume
 * its own role, which only it may do, with the external ID.
 */
export class ApiConsumerConfig extends Construct {
  public readonly secret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, props: ApiConsumerConfigProps) {
    super(scope, id);

    const { consumerName, externalId, principals, api, encryptionKey } = props;
    const stack = cdk.Stack.of(this);

    if (principals.length === 0) {
      throw new Error(`Consumer ${consumerName}: has no principals`);
    }

    const config = {
      region: stack.region,
      apiAccountId: stack.account,
      apiUrl: api.url,
      externalId,
      principals: Object.fromEntries(
        principals.map((principal) => [
          principal.principalName,
          { roleArn: principal.role.roleArn },
        ]),
      ),
    };

    this.secret = new secretsmanager.Secret(this, 'Config', {
      secretName: `/${ContextHelper.get(this, 'prefix')}/consumers/${consumerName}/config`,
      description: `Exchange API connection details for ${consumerName}`,
      encryptionKey,
      // toJsonString resolves the tokens (role ARNs, API URL) inside the JSON.
      secretStringValue: cdk.SecretValue.unsafePlainText(stack.toJsonString(config)),
    });
    this.secret.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'ConsumerRead',
        // Principals may share an account root ARN in development.
        principals: [...new Set(principals.map(({ principal }) => principal.arn))].map(
          (arn) => new iam.ArnPrincipal(arn),
        ),
        actions: ['secretsmanager:GetSecretValue'],
        resources: ['*'],
      }),
    );

    new cdk.CfnOutput(this, 'ConfigSecretArn', {
      value: this.secret.secretArn,
      description: `Connection details to share with ${consumerName} (its only configuration value)`,
    });
  }
}
