import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { GDSEnv } from '@govuk-connect/dev';
import { describe, expect, test } from 'vitest';
import { STANDARD_GATEWAY_RESPONSES } from '../api/gateway-responses.js';
import type { Consumers } from '../consumers/consumer-config.js';
import { TEST_ENV, sharedSubnetIds, sharedVpcId, ssmRef } from '../testing/helpers.js';
import { deleteThingRoute, fixtureRoutes, getThingRoute } from '../testing/routes.js';
import { ContextHelper } from '../utils/context-helper.js';
import { ExchangeApiStack, type ExchangeApiStackProps } from './exchange-api.stack.js';

// Fixture routes, so these tests do not depend on the API's (example) routes.
const synth = (
  { consumers = {}, ...props }: Omit<ExchangeApiStackProps, 'env'> & { consumers?: Consumers } = {},
  developerId?: string,
) => {
  // Skip esbuild bundling: these tests assert on the template, not the bundle.
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  ContextHelper.setAll(app, {
    environment: GDSEnv.DEVELOPMENT,
    appName: 'identifier-exchange',
    developerId,
    // Otherwise they are read from SSM.
    consumers: JSON.stringify(consumers),
  });
  const stack = new ExchangeApiStack(app, 'TestExchangeApiStack', {
    env: TEST_ENV,
    routes: fixtureRoutes,
    ...props,
  });
  return { app, stack, template: Template.fromStack(stack) };
};

const PREFIX = '/development-identifier-exchange';
const CLUSTER_ENDPOINT = `${PREFIX}/dsql/cluster-endpoint`;
const CLIENT_SG = `${PREFIX}/dsql/client-security-group-id`;
const READ_ONLY_ROLE = `${PREFIX}/dsql/read-only-role-arn`;
const READ_WRITE_ROLE = `${PREFIX}/dsql/read-write-role-arn`;
const DELETE_ROLE = `${PREFIX}/dsql/delete-role-arn`;
const DATA_KEY = `${PREFIX}/kms/data-encryption-key-arn`;
const EXECUTE_API_ENDPOINT = `${PREFIX}/network/execute-api-endpoint-id`;

const findFunction = (template: Template, name: string) => {
  const [entry] = Object.entries(
    template.findResources('AWS::Lambda::Function', {
      Properties: { FunctionName: `development-identifier-exchange-api-${name}` },
    }),
  );
  expect(entry, `no function ${name}`).toBeDefined();
  return { id: entry![0], properties: entry![1]['Properties'] };
};
const getThingFunction = (template: Template) => findFunction(template, 'get-thing').properties;

describe('Exchange Api Stack', () => {
  test('reads upstream stack outputs from SSM, not lookups or exports', () => {
    const { app, template } = synth();

    expect(JSON.stringify(template.toJSON())).not.toContain('Fn::ImportValue');
    for (const name of [
      CLUSTER_ENDPOINT,
      CLIENT_SG,
      READ_ONLY_ROLE,
      READ_WRITE_ROLE,
      DATA_KEY,
      EXECUTE_API_ENDPOINT,
    ]) {
      ssmRef(template, name);
    }
    sharedVpcId(template);
    expect(app.synth().manifest.missing ?? []).toEqual([]);
  });

  test('creates a private REST API on the shared execute-api endpoint, with a v1 stage', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Name: 'development-identifier-exchange-exchange-api',
      EndpointConfiguration: {
        Types: ['PRIVATE'],
        VpcEndpointIds: [ssmRef(template, EXECUTE_API_ENDPOINT)],
      },
    });
    template.hasResourceProperties('AWS::ApiGateway::Stage', { StageName: 'v1' });
    template.hasOutput('ExchangeApiUrl', {});
  });

  test('resource policy refuses requests from outside the allowed VPC endpoints', () => {
    const { template } = synth();
    const endpoint = [ssmRef(template, EXECUTE_API_ENDPOINT)];

    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Policy: {
        Statement: [
          {
            Sid: 'DenyOutsideAllowedVpcEndpoints',
            Effect: 'Deny',
            Principal: { AWS: '*' },
            Action: 'execute-api:Invoke',
            Resource: 'execute-api:/*',
            Condition: { StringNotEquals: { 'aws:SourceVpce': endpoint } },
          },
          {
            Sid: 'AllowSignedRequestsFromAllowedAccounts',
            Effect: 'Allow',
            Principal: { AWS: Match.objectLike({ 'Fn::Join': Match.anyValue() }) },
            Action: 'execute-api:Invoke',
            Resource: 'execute-api:/*',
            Condition: { StringEquals: { 'aws:SourceVpce': endpoint } },
          },
        ],
      },
    });
  });

  test('invoker accounts can be allowed explicitly', () => {
    const { template } = synth({ invokerAccountIds: ['210987654321'] });

    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Policy: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: {
              AWS: [
                Match.anyValue(),
                { 'Fn::Join': ['', Match.arrayWith([':iam::210987654321:root'])] },
              ],
            },
          }),
        ]),
      },
    });
  });

  test('requires SigV4 on every method', () => {
    const { template } = synth();

    for (const method of Object.values(template.findResources('AWS::ApiGateway::Method'))) {
      expect(method['Properties'].AuthorizationType).toBe('AWS_IAM');
    }
  });

  test('refuses to synthesize an API with no routes', () => {
    expect(() => synth({ routes: [] })).toThrow('needs at least one route');
  });

  test('an isolated (PR) deployment names everything with the developer ID', () => {
    const { template } = synth({}, 'pr-123');

    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Name: 'pr-123-identifier-exchange-exchange-api',
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'pr-123-identifier-exchange-api-get-thing',
    });
    ssmRef(template, '/pr-123-identifier-exchange/dsql/read-only-role-arn');
    // The shared network stack's outputs keep the environment prefix.
    ssmRef(template, DATA_KEY);
  });

  test('runs route handlers in the isolated subnets as the route database role', () => {
    const { template } = synth();
    const fn = getThingFunction(template);

    expect(fn).toMatchObject({
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      TracingConfig: { Mode: 'Active' },
      VpcConfig: {
        SecurityGroupIds: [ssmRef(template, CLIENT_SG)],
        SubnetIds: sharedSubnetIds(template),
      },
      Environment: {
        Variables: {
          CLUSTER_ENDPOINT: ssmRef(template, CLUSTER_ENDPOINT),
          DATA_ENCRYPTION_KEY_ARN: ssmRef(template, DATA_KEY),
        },
      },
    });
    // getThing is read-only; the role is DataMigratorStack's, not a new one.
    expect(JSON.stringify(fn.Role)).toContain(ssmRef(template, READ_ONLY_ROLE).Ref);
    template.resourceCountIs('AWS::IAM::Role', 0);
    template.resourceCountIs('AWS::IAM::Policy', 0);
  });

  test('logs JSON to a log group with retention, created with the stack', () => {
    const { template } = synth();
    const fn = getThingFunction(template);
    const [logGroupId, logGroup] = Object.entries(
      template.findResources('AWS::Logs::LogGroup', {
        Properties: { LogGroupName: '/aws/lambda/development-identifier-exchange-api-get-thing' },
      }),
    )[0]!;

    expect(logGroup['Properties'].RetentionInDays).toBe(90);
    expect(logGroup['DeletionPolicy']).toBe('Delete');
    expect(fn.LoggingConfig).toEqual({
      LogFormat: 'JSON',
      LogGroup: { Ref: logGroupId },
      ApplicationLogLevel: 'DEBUG',
      SystemLogLevel: 'WARN',
    });
  });

  test('skips the access log group and AccessLogSetting for isolated (PR) stacks', () => {
    const { template } = synth({}, 'pr-35');

    expect(
      Object.keys(
        template.findResources('AWS::Logs::LogGroup', {
          Properties: { LogGroupName: Match.stringLikeRegexp('/aws/apigateway/') },
        }),
      ),
    ).toHaveLength(0);

    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'v1',
      AccessLogSetting: Match.absent(),
    });
  });

  test('creates an API Gateway access log group with retention and structured JSON access logging', () => {
    const { template } = synth();

    const [, logGroup] = Object.entries(
      template.findResources('AWS::Logs::LogGroup', {
        Properties: {
          LogGroupName: `/aws/apigateway/development-identifier-exchange-exchange-api/v1`,
        },
      }),
    )[0]!;

    expect(logGroup['Properties'].RetentionInDays).toBe(90);
    expect(logGroup['DeletionPolicy']).toBe('Delete');

    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'v1',
      AccessLogSetting: {
        DestinationArn: Match.anyValue(),
        Format: Match.stringLikeRegexp('"requestId":"\\$context.requestId"'),
      },
    });
    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      AccessLogSetting: {
        Format: Match.stringLikeRegexp('"httpMethod":"\\$context.httpMethod"'),
      },
    });
  });

  test('in production, logs at INFO and keeps log groups when the stack is deleted', () => {
    const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
    ContextHelper.setAll(app, {
      environment: GDSEnv.PRODUCTION,
      appName: 'identifier-exchange',
      consumers: '{}',
    });
    const template = Template.fromStack(
      new ExchangeApiStack(app, 'ProdExchangeApiStack', { env: TEST_ENV, routes: fixtureRoutes }),
    );

    template.hasResourceProperties('AWS::Lambda::Function', {
      LoggingConfig: Match.objectLike({ ApplicationLogLevel: 'INFO' }),
    });
    template.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Retain' });
  });

  test('a read-write route runs as the read-write role', () => {
    const { template } = synth();

    expect(JSON.stringify(findFunction(template, 'create-thing').properties.Role)).toContain(
      ssmRef(template, READ_WRITE_ROLE).Ref,
    );
  });

  test('a delete route runs as the delete role', () => {
    const { template } = synth({ routes: [...fixtureRoutes, deleteThingRoute] });

    const role = JSON.stringify(findFunction(template, 'delete-thing').properties.Role);
    expect(role).toContain(ssmRef(template, DELETE_ROLE).Ref);
    expect(role).not.toContain(ssmRef(template, READ_WRITE_ROLE).Ref);
  });

  test('binds each route handler to its method, with edge validation', () => {
    const { template } = synth();
    const { id: functionId } = findFunction(template, 'get-thing');

    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'GET',
      AuthorizationType: 'AWS_IAM',
      RequestValidatorId: Match.anyValue(),
      RequestParameters: { 'method.request.path.id': true },
      Integration: {
        Type: 'AWS_PROXY',
        Uri: Match.objectLike({
          'Fn::Join': ['', Match.arrayWith([{ 'Fn::GetAtt': [functionId, 'Arn'] }])],
        }),
      },
    });
    template.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      FunctionName: { 'Fn::GetAtt': [functionId, 'Arn'] },
      Principal: 'apigateway.amazonaws.com',
    });
  });

  test('rejects duplicate operation IDs', () => {
    expect(() => synth({ routes: [getThingRoute, getThingRoute] })).toThrow(
      'Duplicate route operationId: getThing',
    );
  });

  describe('consumers', () => {
    const READER = 'arn:aws:iam::210987654321:role/reader';
    const WRITER = 'arn:aws:iam::210987654321:role/writer';
    const consumers: Consumers = {
      partner: {
        accountId: '210987654321',
        externalId: 'external-id',
        vpcEndpointId: 'vpce-0aaa',
        principals: {
          reader: { arn: READER, endpoints: ['getThing'] },
          writer: { arn: WRITER, endpoints: ['createThing', 'deleteThing'] },
        },
      },
    };
    const synthConsumers = (developerId?: string) =>
      synth({ routes: [...fixtureRoutes, deleteThingRoute], consumers }, developerId);

    const restApiId = (template: Template) =>
      Object.keys(template.findResources('AWS::ApiGateway::RestApi'))[0]!;
    /** The routes a role may invoke, as `<stage>/<method>/<path>`. */
    const invokable = (template: Template, roleName: string) => {
      const [roleId] = Object.keys(
        template.findResources('AWS::IAM::Role', { Properties: { RoleName: roleName } }),
      );
      expect(roleId, `no role ${roleName}`).toBeDefined();
      const policies = Object.values(
        template.findResources('AWS::IAM::Policy', { Properties: { Roles: [{ Ref: roleId }] } }),
      );
      expect(policies).toHaveLength(1);
      const { Statement: statements } = policies[0]!['Properties'].PolicyDocument;
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatchObject({ Effect: 'Allow', Action: 'execute-api:Invoke' });
      return [statements[0].Resource].flat().map((resource) => {
        const parts = resource['Fn::Join'][1];
        // Scoped to this API.
        expect(parts.at(-2)).toEqual({ Ref: restApiId(template) });
        return String(parts.at(-1)).replace(/^\//, '');
      });
    };
    const consumerSecret = (template: Template) => {
      const entries = Object.entries(
        template.findResources('AWS::SecretsManager::Secret', {
          Properties: { Name: '/development-identifier-exchange/consumers/partner/config' },
        }),
      );
      expect(entries).toHaveLength(1);
      return { id: entries[0]![0], properties: entries[0]![1]['Properties'] };
    };
    const consumerRoleId = (template: Template, name: string) =>
      Object.keys(
        template.findResources('AWS::IAM::Role', {
          Properties: { RoleName: `development-identifier-exchange-consumer-partner-${name}` },
        }),
      )[0]!;

    test('without consumers, creates no roles, secrets or keys', () => {
      const { template } = synth();

      template.resourceCountIs('AWS::IAM::Role', 0);
      template.resourceCountIs('AWS::SecretsManager::Secret', 0);
      template.resourceCountIs('AWS::KMS::Key', 0);
    });

    test.each([
      ['reader', READER],
      ['writer', WRITER],
    ])('%s has its own role, which only it can assume, with the external ID', (name, arn) => {
      const { template } = synthConsumers();

      template.resourceCountIs('AWS::IAM::Role', 2);
      template.hasResourceProperties('AWS::IAM::Role', {
        RoleName: `development-identifier-exchange-consumer-partner-${name}`,
        AssumeRolePolicyDocument: {
          Statement: [
            {
              Effect: 'Allow',
              Action: 'sts:AssumeRole',
              Principal: { AWS: arn },
              Condition: { StringEquals: { 'sts:ExternalId': 'external-id' } },
            },
          ],
        },
        ManagedPolicyArns: Match.absent(),
        Policies: Match.absent(),
      });
    });

    test('each role can invoke only the endpoints granted to its principal', () => {
      const { template } = synthConsumers();
      const role = (name: string) => `development-identifier-exchange-consumer-partner-${name}`;

      expect(invokable(template, role('reader'))).toEqual(['v1/GET/things/*']);
      expect(invokable(template, role('writer'))).toEqual(['v1/POST/things', 'v1/DELETE/things/*']);
    });

    test('the consumer has one config secret, with every principal and its role', () => {
      const { template } = synthConsumers();
      template.resourceCountIs('AWS::SecretsManager::Secret', 1);
      const { properties } = consumerSecret(template);

      const config = JSON.stringify(properties.SecretString);
      for (const key of ['region', 'apiAccountId', 'apiUrl', 'externalId', 'principals']) {
        expect(config).toContain(`\\"${key}\\"`);
      }
      for (const name of ['reader', 'writer']) {
        expect(config).toContain(`\\"${name}\\":{\\"roleArn\\":\\"`);
        expect(config).toContain(
          JSON.stringify({ 'Fn::GetAtt': [consumerRoleId(template, name), 'Arn'] }),
        );
      }
      expect(config).toContain('external-id');
      expect(properties.KmsKeyId).toBeDefined();
    });

    test("only the consumer's principals can read its config secret", () => {
      const { template } = synthConsumers();
      const { id } = consumerSecret(template);

      template.hasResourceProperties('AWS::SecretsManager::ResourcePolicy', {
        SecretId: { Ref: id },
        ResourcePolicy: {
          Statement: [
            {
              Sid: 'ConsumerRead',
              Effect: 'Allow',
              Action: 'secretsmanager:GetSecretValue',
              Principal: { AWS: [READER, WRITER] },
              Resource: '*',
            },
          ],
        },
      });
    });

    describe('trusting the whole account (development)', () => {
      const ROOT = 'arn:aws:iam::210987654321:root';
      const synthRoot = () =>
        synth({
          routes: [...fixtureRoutes, deleteThingRoute],
          consumers: {
            partner: {
              ...consumers['partner']!,
              principals: {
                reader: { arn: ROOT, endpoints: ['getThing'] },
                writer: { arn: ROOT, endpoints: ['createThing', 'deleteThing'] },
              },
            },
          },
        });

      test('each role still has its own endpoints and requires the external ID', () => {
        const { template } = synthRoot();
        const role = (name: string) => `development-identifier-exchange-consumer-partner-${name}`;

        for (const name of ['reader', 'writer']) {
          template.hasResourceProperties('AWS::IAM::Role', {
            RoleName: role(name),
            AssumeRolePolicyDocument: {
              Statement: [
                {
                  Effect: 'Allow',
                  Action: 'sts:AssumeRole',
                  Principal: { AWS: ROOT },
                  Condition: { StringEquals: { 'sts:ExternalId': 'external-id' } },
                },
              ],
            },
          });
        }
        expect(invokable(template, role('reader'))).toEqual(['v1/GET/things/*']);
        expect(invokable(template, role('writer'))).toEqual([
          'v1/POST/things',
          'v1/DELETE/things/*',
        ]);
      });

      test('the config secret names the account once', () => {
        const { template } = synthRoot();

        template.hasResourceProperties('AWS::SecretsManager::ResourcePolicy', {
          ResourcePolicy: {
            Statement: [Match.objectLike({ Sid: 'ConsumerRead', Principal: { AWS: ROOT } })],
          },
        });
      });
    });

    test('consumers can decrypt with the config key only through Secrets Manager', () => {
      const { template } = synthConsumers();
      const keys = Object.values(template.findResources('AWS::KMS::Key'));
      expect(keys).toHaveLength(1);
      expect(keys[0]!['Properties'].EnableKeyRotation).toBe(true);

      const statements: Record<string, unknown>[] = keys[0]![
        'Properties'
      ].KeyPolicy.Statement.filter((statement: unknown) =>
        JSON.stringify(statement).includes('210987654321'),
      );
      expect(statements.length).toBeGreaterThan(0);
      for (const statement of statements) {
        expect(statement).toMatchObject({
          Action: ['kms:Decrypt', 'kms:DescribeKey'],
          Condition: {
            StringEquals: { 'kms:ViaService': 'secretsmanager.eu-west-2.amazonaws.com' },
          },
        });
      }
      const trusted = JSON.stringify(statements);
      expect(trusted).toContain(READER);
      expect(trusted).toContain(WRITER);
    });

    test('the resource policy admits consumer endpoints, and never allows everyone', () => {
      const { template } = synthConsumers();
      const endpoints = [ssmRef(template, EXECUTE_API_ENDPOINT), 'vpce-0aaa'];
      const api = template.findResources('AWS::ApiGateway::RestApi')[restApiId(template)]!;
      const [deny, allow, ...others] = api['Properties'].Policy.Statement;

      expect(deny.Condition).toEqual({ StringNotEquals: { 'aws:SourceVpce': endpoints } });
      expect(allow.Condition).toEqual({ StringEquals: { 'aws:SourceVpce': endpoints } });
      // An Allow for * would let a consumer role call every route.
      expect(allow.Principal).not.toEqual({ AWS: '*' });
      expect(allow.Principal).not.toEqual('*');
      expect(others).toEqual([]);
    });

    test('a changed endpoint list is deployed, so the new policy takes effect', () => {
      const deploymentId = (vpcEndpointId: string) =>
        Object.keys(
          synth({
            routes: [...fixtureRoutes, deleteThingRoute],
            consumers: { partner: { ...consumers['partner']!, vpcEndpointId } },
          }).template.findResources('AWS::ApiGateway::Deployment'),
        )[0];

      expect(deploymentId('vpce-0aaa')).not.toEqual(deploymentId('vpce-0bbb'));
    });

    test('an isolated (PR) deployment names consumer resources with the developer ID', () => {
      const { template } = synthConsumers('pr-123');

      template.hasResourceProperties('AWS::IAM::Role', {
        RoleName: 'pr-123-identifier-exchange-consumer-partner-reader',
      });
      template.hasResourceProperties('AWS::SecretsManager::Secret', {
        Name: '/pr-123-identifier-exchange/consumers/partner/config',
      });
      template.hasResourceProperties('AWS::KMS::Alias', {
        AliasName: 'alias/pr-123-identifier-exchange-consumer-config',
      });
    });

    test('rejects an endpoint that is not a route', () => {
      const principals = { reader: { arn: READER, endpoints: ['getNothing'] } };

      expect(() =>
        synth({ consumers: { partner: { ...consumers['partner']!, principals } } }),
      ).toThrow('partner.principals.reader.endpoints.0: must be a route operationId');
    });

    test('rejects a name too long for an IAM role', () => {
      const principals = { [`reader-${'x'.repeat(40)}`]: { arn: READER, endpoints: ['getThing'] } };

      expect(() =>
        synth({ consumers: { partner: { ...consumers['partner']!, principals } } }),
      ).toThrow('longer than 64 characters');
    });
  });

  describe('gateway responses', () => {
    test.each([
      ['BAD_REQUEST_BODY', '400', 'BAD_REQUEST'],
      ['BAD_REQUEST_PARAMETERS', '400', 'BAD_REQUEST'],
      ['UNAUTHORIZED', '401', 'UNAUTHORIZED'],
      ['ACCESS_DENIED', '403', 'FORBIDDEN'],
      ['MISSING_AUTHENTICATION_TOKEN', '403', 'FORBIDDEN'],
      ['INVALID_SIGNATURE', '403', 'FORBIDDEN'],
      ['INTEGRATION_FAILURE', '502', 'BAD_GATEWAY'],
      ['INTEGRATION_TIMEOUT', '504', 'GATEWAY_TIMEOUT'],
    ])('%s returns %s with code %s', (responseType, statusCode, code) => {
      const { template } = synth();

      template.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
        ResponseType: responseType,
        StatusCode: statusCode,
        ResponseTemplates: {
          'application/json': Match.stringLikeRegexp(`"code":"${code}"`),
        },
      });
    });

    test.each(['DEFAULT_4XX', 'DEFAULT_5XX'])(
      '%s keeps API Gateway status code (e.g. 429 when throttled)',
      (responseType) => {
        const { template } = synth();

        template.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
          ResponseType: responseType,
          StatusCode: Match.absent(),
          ResponseTemplates: { 'application/json': Match.anyValue() },
        });
      },
    );

    test('validation failures include API Gateway validation error', () => {
      const { template } = synth();

      template.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
        ResponseType: 'BAD_REQUEST_BODY',
        ResponseTemplates: {
          'application/json': Match.stringLikeRegexp(
            String.raw`"details":\["\$context\.error\.validationErrorString"\]`,
          ),
        },
      });
    });

    test.each(Object.entries(STANDARD_GATEWAY_RESPONSES))(
      '%s template is valid JSON with the API error shape',
      (_id, { template }) => {
        // Substitute the VTL variables the way API Gateway would.
        const rendered = template
          .replaceAll('$context.error.messageString', '"Forbidden"')
          .replaceAll('$context.error.validationErrorString', 'Invalid request body')
          .replaceAll('$context.requestId', 'request-1');
        expect(JSON.parse(rendered)).toEqual({
          code: expect.any(String),
          message: expect.any(String),
          requestId: 'request-1',
          ...(rendered.includes('details') && { details: ['Invalid request body'] }),
        });
      },
    );
  });
});
